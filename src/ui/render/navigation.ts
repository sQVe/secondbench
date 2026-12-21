import { pick, zoom } from './geometry.ts';
import type { Point } from './geometry.ts';
import type { surface, Display, Contact } from './surface.ts';

export type Placement = Contact & {
  readonly lift: boolean;
  readonly inspect: boolean;
  readonly padId: string | null;
};

const initialOrbit = { tilt: 0.66, turn: 0.28 };
const speed = 0.006;
const maximumTilt = 1.23;
const minimumTilt = 0.01;
const fitFraction = 0.84;
const orbitFraction = 0.67;
const maximumZoom = 10;
const wheelSensitivity = 0.0015;
const dragThreshold = 4;

export const attach = (
  target: ReturnType<typeof surface>,
  node: HTMLElement,
  initial: Display,
  send: (point: Placement) => void,
): { update: (next: Display) => void; detach: () => void } => {
  const { canvas, board } = target;

  node.append(canvas);
  let display = initial;
  let view = { x: 0, y: 0, scale: 1 };
  let minimum = 1;
  let orbit = initialOrbit;
  const saved = new Map<Display['mode'], { view: typeof view; minimum: number }>();

  const draw = () => {
    target.draw(view, display, orbit);
  };

  const fit = () => {
    const width = node.clientWidth;
    const height = node.clientHeight;

    if (!width || !height) {
      return;
    }

    if (display.mode === '3D') {
      orbit = initialOrbit;
    }

    target.resize(width, height);
    const fraction = display.mode === '3D' ? orbitFraction : fitFraction;

    minimum = Math.min(width / board.width, height / board.height) * fraction;

    view = {
      x: (width - board.width * minimum) / 2,
      y: (height - board.height * minimum) / 2,
      scale: minimum,
    };

    draw();
  };

  const pan = (from: Point, to: Point) => {
    view = {
      ...view,
      x: view.x + (to.x - from.x) * view.scale,
      y: view.y + (to.y - from.y) * view.scale,
    };

    draw();
  };

  const observer = new ResizeObserver(() => {
    saved.clear();
    fit();
  });

  observer.observe(node);
  const controller = new AbortController();
  const { signal } = controller;

  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();

      const scale = Math.min(
        minimum * maximumZoom,
        Math.max(minimum / 2, view.scale * Math.exp(-event.deltaY * wheelSensitivity)),
      );

      const anchor = { x: event.offsetX, y: event.offsetY };
      const before = target.ground(anchor);

      view = zoom(view, anchor, scale);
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
        orbit = {
          turn: orbit.turn - x * speed,
          tilt: Math.max(minimumTilt, Math.min(maximumTilt, orbit.tilt + y * speed)),
        };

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
        const hit = point ? pick(board, point, display.mode === 'Boardview') : null;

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

      const changed = next.mode !== display.mode;

      if (changed) {
        saved.set(display.mode, { view, minimum });
        const previous = saved.get(next.mode);

        if (previous) {
          view = previous.view;
          minimum = previous.minimum;
        }
      }

      display = next;

      const first = changed && !saved.has(next.mode);

      if (reset || first) {
        fit();
      } else {
        draw();
      }
    },
    detach() {
      observer.disconnect();
      controller.abort();
      canvas.remove();
    },
  };
};
