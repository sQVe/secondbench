import { boardFace } from '../../core/board.ts';
import { pick, unproject, zoom } from './geometry.ts';
import type { Camera, Point } from './geometry.ts';
import type { surface, Display, Contact } from './surface.ts';

export type Interaction = Placement | 'flip' | 'above' | 'below';

type Placement = Contact & {
  readonly lift: boolean;
  readonly inspect: boolean;
  readonly padId: string | null;
};

interface Size {
  readonly width: number;
  readonly height: number;
}

const initialOrbit = { tilt: 0.66, turn: 0.28 };
const speed = 0.006;
const minimumTilt = 0.01;
const maximumTilt = Math.PI - minimumTilt;
const fitFraction = 0.84;
const orbitFraction = 0.67;
const maximumZoom = 10;
const wheelSensitivity = 0.0015;
const dragThreshold = 4;

// A resize can put the current scale outside the new limits. Allow a gradual return.
export const wheelScale = (scale: number, fit: number, delta: number): number => {
  const lower = Math.min(scale, fit / 2);
  const upper = Math.max(scale, fit * maximumZoom);

  return Math.min(upper, Math.max(lower, scale * Math.exp(-delta * wheelSensitivity)));
};

export const framing = (
  board: Size,
): {
  sync: (linked: boolean) => void;
  frame: (mode: Display['mode'], size: Size) => Camera;
  move: (mode: Display['mode'], camera: Camera) => void;
  fit: (mode: Display['mode']) => void;
} => {
  const positions = new Map<Display['mode'], Camera | undefined>();
  let center = { x: 0, y: 0 };
  let linked = true;
  let lastFlat: 'Microscope' | 'Boardview' = 'Microscope';

  const save = (mode: Display['mode'], focus: Camera | undefined) => {
    positions.set(mode, focus);

    if (linked && mode !== '3D') {
      const other = mode === 'Microscope' ? 'Boardview' : 'Microscope';

      positions.set(other, focus);
    }
  };

  return {
    sync(next) {
      linked = next;

      if (linked) {
        save(lastFlat, positions.get(lastFlat));
      }
    },
    frame(mode, size) {
      if (mode !== '3D') {
        lastFlat = mode;
      }

      const focus = positions.get(mode);

      center = { x: size.width / 2, y: size.height / 2 };
      const fraction = mode === '3D' ? orbitFraction : fitFraction;

      const scale =
        focus?.scale ?? Math.min(size.width / board.width, size.height / board.height) * fraction;

      return {
        x: center.x - (focus?.x ?? board.width / 2) * scale,
        y: center.y - (focus?.y ?? board.height / 2) * scale,
        scale,
      };
    },
    move(mode, camera) {
      save(mode, { ...unproject(camera, center), scale: camera.scale });
    },
    fit(mode) {
      save(mode, undefined);
    },
  };
};

export const attach = (
  target: ReturnType<typeof surface>,
  node: HTMLElement,
  initial: Display,
  send: (point: Interaction) => void,
): { update: (next: Display) => void; detach: () => void } => {
  const { canvas, board } = target;

  node.append(canvas);
  let display = initial;
  const views = framing(board);

  views.sync(initial.linked);
  let size = { width: 1, height: 1 };
  let orbit = initialOrbit;
  let view = views.frame(display.mode, size);

  const draw = () => {
    view = views.frame(display.mode, size);
    target.draw(view, display, orbit);
  };

  const pan = (from: Point, to: Point) => {
    views.move(display.mode, {
      ...view,
      x: view.x + (to.x - from.x) * view.scale,
      y: view.y + (to.y - from.y) * view.scale,
    });

    draw();
  };

  const observer = new ResizeObserver(() => {
    const width = node.clientWidth;
    const height = node.clientHeight;

    if (!width || !height) {
      return;
    }

    size = { width, height };
    target.resize(width, height);
    draw();
  });

  observer.observe(node);
  const controller = new AbortController();
  const { signal } = controller;

  globalThis.addEventListener(
    'keydown',
    (event) => {
      const modified = event.ctrlKey || event.metaKey || event.altKey;

      if (event.key.toLowerCase() !== 'f' || event.repeat || modified) {
        return;
      }

      if (event.target instanceof HTMLElement) {
        if (event.target.isContentEditable || event.target.matches('input, textarea, select')) {
          return;
        }
      }

      event.preventDefault();
      send('flip');
    },
    { signal },
  );

  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();

      const minimum = Math.min(size.width / board.width, size.height / board.height) * fitFraction;

      const scale = wheelScale(view.scale, minimum, event.deltaY);

      const anchor = { x: event.offsetX, y: event.offsetY };
      const before = target.ground(anchor);

      const mirrored = display.back ? { x: size.width - anchor.x, y: anchor.y } : anchor;
      const cursor = before ? mirrored : { x: size.width / 2, y: size.height / 2 };

      views.move(display.mode, zoom(view, cursor, scale));
      draw();

      if (display.mode === '3D' && before) {
        const after = target.ground(anchor);

        if (after) {
          pan(before, after);
        }
      }
    },
    { signal, passive: false },
  );

  let start: Point | null = null;
  let dragging = false;
  let rotating = false;

  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.isPrimary || event.button > 1) {
        return;
      }

      canvas.setPointerCapture(event.pointerId);
      start = { x: event.offsetX, y: event.offsetY };
      dragging = event.button === 1;
      rotating = display.mode === '3D' && !dragging && !event.shiftKey;
    },
    { signal },
  );

  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (!start || !canvas.hasPointerCapture(event.pointerId)) {
        return;
      }

      const x = event.offsetX - start.x;
      const y = event.offsetY - start.y;

      if (!dragging && Math.hypot(x, y) < dragThreshold) {
        return;
      }

      dragging = true;
      const next = { x: event.offsetX, y: event.offsetY };

      if (rotating) {
        const below = orbit.tilt > Math.PI / 2;

        orbit = {
          turn: orbit.turn - x * speed,
          tilt: Math.max(minimumTilt, Math.min(maximumTilt, orbit.tilt + y * speed)),
        };

        const nextBelow = orbit.tilt > Math.PI / 2;

        if (below !== nextBelow) {
          const direction = nextBelow ? 'below' : 'above';

          send(direction);
        }

        draw();
      } else {
        const from = target.ground(start);
        const to = target.ground(next);

        if (from && to) {
          pan(from, to);
        }
      }

      start = next;
    },
    { signal },
  );

  canvas.addEventListener(
    'pointerup',
    (event) => {
      if (!start || !canvas.hasPointerCapture(event.pointerId)) {
        return;
      }

      if (!dragging) {
        const inspect = event.shiftKey || display.mode === 'Boardview';
        const lift = !inspect && target.onProbe(start);
        const point = lift ? display.probe : target.locate(start);

        const hit = point
          ? pick(boardFace(board, point.back), point, display.mode === 'Boardview')
          : null;

        if (hit && point) {
          send({
            ...point,
            lift,
            padId: hit.pad?.id ?? null,
            inspect,
          });
        }
      }

      start = null;
    },
    { signal },
  );

  canvas.addEventListener(
    'lostpointercapture',
    () => {
      start = null;
    },
    { signal },
  );

  return {
    update(next: Display) {
      const reset = next.fit !== display.fit;

      if (next.linked !== display.linked) {
        views.sync(next.linked);
      }

      display = next;

      if (reset) {
        views.fit(display.mode);

        if (display.mode === '3D') {
          orbit = initialOrbit;
        }
      }

      draw();
    },
    detach() {
      observer.disconnect();
      controller.abort();
      canvas.remove();
    },
  };
};
