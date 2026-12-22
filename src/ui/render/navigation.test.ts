import { afterEach, beforeEach, expect, it, vi } from '@effect/vitest';

import board from '../../../boards/gm702b/board.json';
import type { Camera, Point } from './geometry.ts';
import { attach, framing, orbitTilt, paintOnFrame, wheelScale } from './navigation.ts';
import type { Display } from './surface.ts';

const initialDisplay: Display = {
  back: false,
  linked: true,
  fit: 0,
  net: '',
  probe: null,
  lighting: { brightness: 100, reflection: 80, angle: 0 },
  mode: 'Microscope',
};

let keyboard: EventTarget;

beforeEach(() => {
  keyboard = new EventTarget();
  vi.stubGlobal('addEventListener', keyboard.addEventListener.bind(keyboard));

  vi.stubGlobal(
    'HTMLElement',
    class {
      matches = () => false;
    },
  );

  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);

  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const open = (initial: Display) => {
  let display = initial;
  let view: Camera = { x: 0, y: 0, scale: 1 };
  const send = vi.fn<Parameters<typeof attach>[3]>();

  const canvas = Object.assign(new EventTarget(), {
    setPointerCapture: () => undefined,
    hasPointerCapture: () => true,
    remove: () => undefined,
  }) as unknown as HTMLCanvasElement;

  const target = {
    board,
    canvas,
    resize: () => undefined,
    aim: (next: Camera) => {
      view = next;
    },
    draw: (next: Camera, current: Display) => {
      view = next;
      display = current;
    },
    ground: (point: Point) => point,
    locate: () => ({ x: board.width / 2, y: board.height / 2, back: display.back }),
    onProbe: () => display.probe !== null,
    dispose: () => undefined,
  };

  const node = { append: () => undefined } as unknown as HTMLElement;
  const { update } = attach(target, node, initial, send);

  const point = (type: string, x: number) => {
    const init = { isPrimary: true, pointerId: 1, button: 0, shiftKey: false };

    canvas.dispatchEvent(Object.assign(new Event(type), init, { offsetX: x, offsetY: 0 }));
  };

  return { canvas, send, update, point, view: () => view };
};

const placed = { x: 0, y: 0, back: false };

it.each([
  ['the board flips', initialDisplay, { ...initialDisplay, back: true }],
  ['the view changes', initialDisplay, { ...initialDisplay, mode: 'Boardview' }],
  [
    'the board flips under a probe',
    { ...initialDisplay, probe: placed },
    { ...initialDisplay, back: true },
  ],
] satisfies [string, Display, Display][])(
  'drops a press when %s before release',
  (_, before, after) => {
    const { send, update, point } = open(before);

    point('pointerdown', 10);
    update(after);
    point('pointerup', 10);
    expect(send).not.toHaveBeenCalled();
    point('pointerdown', 10);
    point('pointerup', 10);
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ back: after.back }));
  },
);

it('drops a press as soon as F asks for a flip', () => {
  const { send, point } = open(initialDisplay);

  point('pointerdown', 10);
  keyboard.dispatchEvent(Object.assign(new Event('keydown'), { key: 'f' }));
  point('pointerup', 10);
  expect(send).toHaveBeenCalledExactlyOnceWith('flip');
});

it('drops a press that spans a restored context', () => {
  const { canvas, send, point } = open(initialDisplay);

  point('pointerdown', 10);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  point('pointerup', 10);
  expect(send).not.toHaveBeenCalled();
  point('pointerdown', 10);
  point('pointerup', 10);
  expect(send).toHaveBeenCalledOnce();
});

it('keeps a press through changes that leave the board in place', () => {
  const { send, update, point } = open({ ...initialDisplay, probe: placed });

  point('pointerdown', 10);

  update({
    ...initialDisplay,
    probe: placed,
    lighting: { ...initialDisplay.lighting, brightness: 120 },
  });

  point('pointerup', 10);
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lift: true }));
});

it('still pans when a dropped press turns into a drag', () => {
  const { send, update, point, view } = open(initialDisplay);

  point('pointerdown', 10);
  update({ ...initialDisplay, back: true });
  const before = view().x;

  point('pointermove', 60);
  point('pointerup', 60);
  expect(view().x).not.toBe(before);
  expect(send).not.toHaveBeenCalled();
});

it('draws the latest input once per refresh and cancels superseded paints', () => {
  const callbacks = new Map<number, FrameRequestCallback>();
  const shown: number[] = [];
  let next = 0;
  let focus = 0;

  const clock = {
    requestAnimationFrame(callback: FrameRequestCallback) {
      const id = next++;
      callbacks.set(id, callback);

      return id;
    },
    cancelAnimationFrame(id: number) {
      callbacks.delete(id);
    },
  };

  const refresh = () => {
    const batch = [...callbacks.values()];
    callbacks.clear();

    for (const callback of batch) {
      callback(0);
    }
  };

  const frame = paintOnFrame(clock, () => {
    shown.push(focus);
  });

  for (const value of [1, 2, 3, 4]) {
    focus = value;
    frame.request();
  }

  expect(shown).toEqual([]);
  refresh();
  expect(shown).toEqual([4]);
  focus = 5;
  frame.request();
  frame.cancel();
  refresh();
  expect(shown).toEqual([4]);
  focus = 6;
  frame.request();
  refresh();
  expect(shown).toEqual([4, 6]);
});

it('links Microscope and Boardview while keeping 3D navigation and fitting independent', () => {
  const views = framing({ width: 25, height: 20 });
  const size = { width: 800, height: 600 };
  const top = views.frame('Microscope', size);
  const orbit = views.frame('3D', size);
  const close = { x: -100, y: -200, scale: 50 };
  const angled = { x: 100, y: 80, scale: 40 };
  views.move('Microscope', close);
  expect(views.frame('Boardview', size)).toEqual(close);
  expect(views.frame('3D', size)).toEqual(orbit);
  views.move('3D', angled);
  expect(views.frame('Microscope', size)).toEqual(close);
  expect(views.frame('3D', size)).toEqual(angled);
  views.fit('3D');
  expect(views.frame('3D', size)).toEqual(orbit);
  expect(views.frame('Boardview', size)).toEqual(close);
  views.move('Boardview', { ...close, x: 100 });

  expect(views.frame('Microscope', { width: 900, height: 700 })).toEqual({
    x: 150,
    y: -150,
    scale: 50,
  });

  views.fit('Microscope');
  expect(views.frame('Boardview', size)).toEqual(top);
});

it('never reverses a wheel gesture after resizing beyond the zoom limits', () => {
  expect(wheelScale(200, 10, -1)).toBe(200);
  expect(wheelScale(200, 10, 1)).toBeLessThan(200);
  expect(wheelScale(200, 10, 1)).toBeGreaterThan(100);
  expect(wheelScale(5, 20, 1)).toBe(5);
  expect(wheelScale(5, 20, -1)).toBeGreaterThan(5);
  expect(wheelScale(5, 20, -1)).toBeLessThan(10);
});

it('unlinks at the current position and relinks from the most recent flat view even in 3D', () => {
  const views = framing({ width: 25, height: 20 });
  const size = { width: 800, height: 600 };
  const close = { x: -100, y: -200, scale: 50 };
  const fit = views.frame('Microscope', size);
  views.move('Microscope', close);
  views.sync(false);
  expect(views.frame('Boardview', size)).toEqual(close);
  views.fit('Boardview');
  expect(views.frame('Microscope', size)).toEqual(close);
  expect(views.frame('Boardview', size)).toEqual(fit);
  const orbit = views.frame('3D', size);
  views.sync(true);
  expect(views.frame('Microscope', size)).toEqual(fit);
  expect(views.frame('3D', size)).toEqual(orbit);
});

it('stays on the selected face after repeated large orbit drags and reverses immediately', () => {
  const low = orbitTilt(0.66, 320);
  expect(low).toBeLessThan(Math.PI / 2);
  expect(orbitTilt(low, 1000)).toBe(low);
  expect(orbitTilt(low, -1)).toBeLessThan(low);
  expect(orbitTilt(low, -1000)).toBeGreaterThan(0);
});
