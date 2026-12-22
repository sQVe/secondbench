import { expect, it } from '@effect/vitest';

import { framing, orbitTilt, paintOnFrame, wheelScale } from './navigation.ts';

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
