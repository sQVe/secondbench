import { onTip, pick, unproject, zoom } from './geometry.ts';
import type { Point } from './geometry.ts';
import type { surface } from './surface.ts';

export type Placement = Point & {
  readonly lift: boolean;
  readonly inspect: boolean;
  readonly padId: string | null;
};

export interface Display {
  readonly fit: number;
  readonly probe: Point | null;
}

const fitFraction = 0.84;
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

  const draw = () => {
    target.draw(view, display.probe);
  };

  const fit = () => {
    const width = node.clientWidth;
    const height = node.clientHeight;

    if (!width || !height) {
      return;
    }

    target.resize(width, height);
    minimum = Math.min(width / board.width, height / board.height) * fitFraction;

    view = {
      x: (width - board.width * minimum) / 2,
      y: (height - board.height * minimum) / 2,
      scale: minimum,
    };

    draw();
  };

  const observer = new ResizeObserver(fit);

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

      view = zoom(view, { x: event.offsetX, y: event.offsetY }, scale);
      draw();
    },
    { signal, passive: false },
  );

  let start: Point | null = null;
  let dragging = false;

  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.isPrimary || event.button > 1) {
        return;
      }

      canvas.setPointerCapture(event.pointerId);
      start = { x: event.offsetX, y: event.offsetY };
      dragging = event.button === 1;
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
      view = { ...view, x: view.x + x, y: view.y + y };
      start = { x: event.offsetX, y: event.offsetY };
      draw();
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
        const point = unproject(view, start);
        const hit = pick(board, point);

        if (hit) {
          send({
            ...point,
            lift: onTip(display.probe, point, view.scale),
            padId: hit.pad?.id ?? null,
            inspect: event.shiftKey,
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

      display = next;

      if (reset) {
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
