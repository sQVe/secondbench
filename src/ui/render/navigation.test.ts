import { afterEach, beforeEach, expect, it, vi } from '@effect/vitest';

import board from '../../../boards/gm702b/board.json';
import { withoutParts } from '../../core/board.ts';
import { pick } from './geometry.ts';
import type { Camera, Point } from './geometry.ts';
import { attach, framing, orbitTilt, paintOnFrame, wheelScale } from './navigation.ts';
import type { Display } from './surface.ts';

const initialDisplay: Display = {
  back: false,
  linked: true,
  fit: 0,
  net: '',
  leads: { red: null, black: null },
  removedParts: [],
  lighting: { brightness: 100, reflection: 80, angle: 0 },
  mode: 'Microscope',
};

let keyboard: EventTarget;
let resize: () => void;
let dialog: object | null;
let spot: Point;

beforeEach(() => {
  dialog = null;
  spot = { x: board.width / 2, y: board.height / 2 };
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
      constructor(changed: () => void) {
        resize = changed;
      }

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
  let settled = true;
  const send = vi.fn<Parameters<typeof attach>[3]>();

  const captured = new Set<number>();

  const canvas = Object.assign(new EventTarget(), {
    setPointerCapture: (pointerId: number) => captured.add(pointerId),
    hasPointerCapture: (pointerId: number) => captured.has(pointerId),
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
    locate: () => ({ ...spot, back: display.back }),
    settled: () => settled,
    coat: () => undefined,
    leadAt: () => (['red', 'black'] as const).find((name) => display.leads[name]) ?? null,
    dispose: () => undefined,
  };

  const node = {
    append: () => undefined,
    clientWidth: 800,
    clientHeight: 600,
    ownerDocument: { querySelector: () => dialog },
  } as unknown as HTMLElement;

  const { update } = attach(target, node, initial, send);

  // A browser captures every touch by itself and reports the end of each capture.
  const point = (type: string, x: number, pointerId = 1, isPrimary = pointerId === 1) => {
    const init = { isPrimary, pointerId, button: 0, shiftKey: false, offsetX: x, offsetY: 0 };

    if (type === 'pointerdown') {
      captured.add(pointerId);
    }

    canvas.dispatchEvent(Object.assign(new Event(type), init));

    if (type === 'pointerup' || type === 'pointercancel') {
      captured.delete(pointerId);
      canvas.dispatchEvent(Object.assign(new Event('lostpointercapture'), init));
    }
  };

  const wheel = (x: number, deltaY: number) => {
    canvas.dispatchEvent(Object.assign(new Event('wheel'), { offsetX: x, offsetY: 0, deltaY }));
  };

  const turn = (turning: boolean) => {
    settled = !turning;
  };

  return { canvas, send, update, point, wheel, turn, view: () => view };
};

const placed = { x: 0, y: 0, back: false };

it.each([
  ['the board flips', initialDisplay, { ...initialDisplay, back: true }],
  ['the view changes', initialDisplay, { ...initialDisplay, mode: 'Boardview' }],
  [
    'the board flips under a probe',
    { ...initialDisplay, leads: { red: placed, black: null } },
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

it('keeps the board as it is while a dialog is open', () => {
  const { send } = open(initialDisplay);

  dialog = {};
  keyboard.dispatchEvent(Object.assign(new Event('keydown'), { key: 'f' }));
  expect(send).not.toHaveBeenCalled();
});

it.each([
  [
    'Fit',
    ({ update }) => {
      update({ ...initialDisplay, fit: 1 });
    },
  ],
  [
    'a resize',
    () => {
      resize();
    },
  ],
  [
    'a zoom',
    ({ wheel }) => {
      wheel(12, -100);
    },
  ],
] satisfies [string, (bench: ReturnType<typeof open>) => void][])(
  'drops a press when %s moves the board under it',
  (_, change) => {
    const bench = open(initialDisplay);

    resize();
    bench.point('pointerdown', 10);
    change(bench);
    bench.point('pointerup', 12);
    expect(bench.send).not.toHaveBeenCalled();
    bench.point('pointerdown', 10);
    bench.point('pointerup', 10);
    expect(bench.send).toHaveBeenCalledOnce();
  },
);

it('keeps a press when the wheel is already at the zoom limit', () => {
  const { send, point, wheel, view } = open(initialDisplay);

  resize();
  wheel(10, -100_000);
  const { scale } = view();

  point('pointerdown', 10);
  wheel(10, -100);
  point('pointerup', 10);
  expect(view().scale).toBe(scale);
  expect(send).toHaveBeenCalledOnce();
});

it('drops a press that starts while the board is turning', () => {
  const { send, point, turn } = open({ ...initialDisplay, mode: '3D' });

  turn(true);
  point('pointerdown', 10);
  turn(false);
  point('pointerup', 10);
  expect(send).not.toHaveBeenCalled();
  point('pointerdown', 10);
  point('pointerup', 10);
  expect(send).toHaveBeenCalledOnce();
});

it('leaves a press and a drag to the pointer that started them', () => {
  const { send, point, view } = open(initialDisplay);

  resize();
  point('pointerdown', 10);
  point('pointerup', 300, 2);
  expect(send).not.toHaveBeenCalled();
  point('pointerup', 10);
  expect(send).toHaveBeenCalledOnce();
  point('pointerdown', 10);
  const before = view();

  point('pointermove', 300, 2);
  expect(view()).toEqual(before);
  point('pointermove', 60);
  expect(view().x - before.x).toBeCloseTo(50 * before.scale);
});

it.each([
  { first: 1, second: 2, end: 'pointerup' },
  { first: 2, second: 1, end: 'pointerup' },
  { first: 2, second: 1, end: 'pointercancel' },
] as const)(
  'never clicks with two fingers when $first ends first by $end',
  ({ first, second, end }) => {
    const { send, point } = open(initialDisplay);
    const at = { 1: 10, 2: 200 };

    point('pointerdown', 10);
    point('pointerdown', 200, 2);
    point(end, at[first], first);
    point('pointerup', at[second], second);
    expect(send).not.toHaveBeenCalled();
    point('pointerdown', 10);
    point('pointerup', 10);
    expect(send).toHaveBeenCalledOnce();
  },
);

it.each([
  { other: 'finger', isPrimary: false, end: 'pointerup' },
  { other: 'finger', isPrimary: false, end: 'pointercancel' },
  { other: 'mouse', isPrimary: true, end: 'pointerup' },
])('keeps a drag through the $end of another $other', ({ isPrimary, end }) => {
  const { send, point, view } = open(initialDisplay);

  resize();
  point('pointerdown', 10);
  point('pointermove', 60);
  const before = view();

  point('pointerdown', 200, 2, isPrimary);
  point('pointermove', 260, 2, isPrimary);
  point(end, 260, 2, isPrimary);
  expect(view()).toEqual(before);
  point('pointermove', 110);
  expect(before.x - view().x).toBeCloseTo(-50 * before.scale);
  point('pointerup', 110);
  expect(send).not.toHaveBeenCalled();
});

it.each(['pointercancel', 'lostpointercapture'])(
  'ends a press and a drag on their own %s',
  (end) => {
    const { canvas, send, point, view } = open(initialDisplay);

    const finish = () => {
      if (end === 'pointercancel') {
        point(end, 60);
      } else {
        canvas.dispatchEvent(Object.assign(new Event(end), { pointerId: 1 }));
      }
    };

    resize();
    point('pointerdown', 10);
    finish();
    point('pointerup', 10);
    expect(send).not.toHaveBeenCalled();
    point('pointerdown', 10);
    point('pointermove', 60);
    finish();
    const before = view();

    point('pointermove', 110);
    expect(view()).toEqual(before);
  },
);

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
  const { send, update, point } = open({ ...initialDisplay, leads: { red: placed, black: null } });

  point('pointerdown', 10);

  update({
    ...initialDisplay,
    leads: { red: placed, black: null },
    lighting: { ...initialDisplay.lighting, brightness: 120 },
  });

  point('pointerup', 10);
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lift: 'red' }));
});

it('names the lead whose contact was clicked', () => {
  const { send, point } = open({ ...initialDisplay, leads: { red: null, black: placed } });

  point('pointerdown', 10);
  point('pointerup', 10);

  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ ...placed, lift: 'black' }),
  );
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

it('reaches the pad that a removed part covered', () => {
  const covered = board.parts.flatMap(({ reference, pads }) =>
    pads
      .map(({ id, x, y }) => ({ reference, id, at: { x, y } }))
      .filter(({ at }) => pick(board, at)?.pad === null)
      .filter(({ id, at }) => pick(withoutParts(board, [reference]), at)?.pad?.id === id),
  );

  const [first] = covered;

  if (!first) {
    throw new Error('Missing fixture');
  }

  spot = first.at;
  const { send, update, point } = open(initialDisplay);

  update({ ...initialDisplay, removedParts: [first.reference] });
  point('pointerdown', 10);
  point('pointerup', 10);
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ padId: first.id }));
});

it('clears the highlight on Escape unless a dialog has the keyboard', () => {
  const { send } = open({ ...initialDisplay, net: '3.3V' });
  dialog = {};
  keyboard.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  expect(send).not.toHaveBeenCalled();
  dialog = null;
  keyboard.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  expect(send).toHaveBeenCalledExactlyOnceWith('clear');
});
