import { boardFace, withoutParts } from '../../core/board.ts';
import { pick, unproject, zoom } from './geometry.ts';
import type { Camera, Point } from './geometry.ts';
import { radians } from './placement.ts';
import type { surface, Display, Contact, Lead } from './surface.ts';

export type Interaction = Placement | 'flip' | 'clear';

type Placement = Contact & {
  /** The lead whose contact was clicked. */
  readonly lift: Lead | null;
  readonly inspect: boolean;
  readonly padId: string | null;
};

interface Size {
  readonly width: number;
  readonly height: number;
}

const editing = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  return (
    target.isContentEditable || target.matches('input:not([type="checkbox"]), textarea, select')
  );
};

const initialOrbit = { tilt: 0.66, turn: 0.28 };
const speed = 0.006;
const minimumTilt = 0.01;
const limitDegrees = 72;
const maximumTilt = radians(limitDegrees);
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

export const orbitTilt = (tilt: number, delta: number): number =>
  Math.max(minimumTilt, Math.min(maximumTilt, tilt + delta * speed));

export const paintOnFrame = (
  clock: Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame'>,
  paint: () => void,
): { request: () => void; cancel: () => void } => {
  let pending: number | undefined;

  return {
    request() {
      pending ??= clock.requestAnimationFrame(() => {
        pending = undefined;
        paint();
      });
    },
    cancel() {
      if (pending !== undefined) {
        clock.cancelAnimationFrame(pending);
        pending = undefined;
      }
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
  // A press may touch the board only while the view it started on stays in place.
  let touching = false;

  const paint = () => {
    target.draw(view, display, orbit);
  };

  const pending = paintOnFrame(globalThis, paint);

  const draw = () => {
    pending.cancel();
    view = views.frame(display.mode, size);
    paint();
  };

  // The next event needs the new projection even if the display hasn't refreshed yet.
  const move = () => {
    view = views.frame(display.mode, size);
    target.aim(view, display, orbit);
    pending.request();
  };

  const pan = (from: Point, to: Point) => {
    views.move(display.mode, {
      ...view,
      x: view.x + (to.x - from.x) * view.scale,
      y: view.y + (to.y - from.y) * view.scale,
    });

    move();
  };

  const observer = new ResizeObserver(() => {
    const width = node.clientWidth;
    const height = node.clientHeight;

    if (!width || !height) {
      return;
    }

    size = { width, height };
    touching = false;
    target.resize(width, height);
    draw();
  });

  observer.observe(node);
  const controller = new AbortController();
  const { signal } = controller;

  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      touching = false;
      draw();
    },
    { signal },
  );

  globalThis.addEventListener(
    'keydown',
    (event) => {
      const modified = event.ctrlKey || event.metaKey || event.altKey;

      const clear = event.key === 'Escape' && display.net !== '';
      const flip = event.key.toLowerCase() === 'f';

      const handled = clear || flip;

      if (!handled || event.repeat || modified) {
        return;
      }

      // The page behind an open dialog takes no keys.
      if (node.ownerDocument.querySelector('dialog:modal') !== null) {
        return;
      }

      if (editing(event.target)) {
        return;
      }

      event.preventDefault();
      touching = false;
      const command = clear ? 'clear' : 'flip';

      send(command);
    },
    { signal },
  );

  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();

      const minimum = Math.min(size.width / board.width, size.height / board.height) * fitFraction;

      const scale = wheelScale(view.scale, minimum, event.deltaY);

      if (scale === view.scale) {
        return;
      }

      touching = false;
      const anchor = { x: event.offsetX, y: event.offsetY };
      const before = target.ground(anchor);

      const mirrored = display.back ? { x: size.width - anchor.x, y: anchor.y } : anchor;
      const cursor = before ? mirrored : { x: size.width / 2, y: size.height / 2 };

      views.move(display.mode, zoom(view, cursor, scale));
      move();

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
  let pointer: number | undefined;

  const holds = (id: number | undefined) =>
    id !== undefined && id === pointer && canvas.hasPointerCapture(id);

  let dragging = false;
  let rotating = false;

  canvas.addEventListener(
    'pointerdown',
    (event) => {
      // A second contact makes this more than a click, but the first one keeps its drag.
      if (start && event.pointerId !== pointer && holds(pointer)) {
        touching = false;

        return;
      }

      if (!event.isPrimary || event.button > 1) {
        return;
      }

      canvas.setPointerCapture(event.pointerId);
      pointer = event.pointerId;
      start = { x: event.offsetX, y: event.offsetY };
      dragging = event.button === 1;
      touching = !dragging && target.settled();
      rotating = display.mode === '3D' && !dragging && !event.shiftKey;
    },
    { signal },
  );

  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (!start || !holds(event.pointerId)) {
        return;
      }

      const x = event.offsetX - start.x;
      const y = event.offsetY - start.y;

      if (!dragging && Math.hypot(x, y) < dragThreshold) {
        return;
      }

      dragging = true;
      touching = false;
      const next = { x: event.offsetX, y: event.offsetY };

      if (rotating) {
        orbit = { turn: orbit.turn - x * speed, tilt: orbitTilt(orbit.tilt, y) };
        move();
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
      if (!start || !holds(event.pointerId)) {
        return;
      }

      if (touching) {
        const inspect = event.shiftKey || display.mode === 'Boardview';
        const lift = inspect ? null : target.leadAt(start);
        const point = lift ? display.leads[lift] : target.locate(start);

        const shown = withoutParts(board, display.removedParts);

        const hit = point
          ? pick(boardFace(shown, point.back), point, display.mode === 'Boardview')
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
    (event) => {
      if (event.pointerId === pointer) {
        start = null;
      }
    },
    { signal },
  );

  return {
    update(next: Display) {
      const reset = next.fit !== display.fit;

      if (next.linked !== display.linked) {
        views.sync(next.linked);
      }

      if (reset || next.back !== display.back || next.mode !== display.mode) {
        touching = false;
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
      pending.cancel();
      observer.disconnect();
      controller.abort();
      canvas.remove();
    },
  };
};
