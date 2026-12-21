import { expect, it } from '@effect/vitest';

import { framing, wheelScale } from './navigation.ts';

it('links Top and Boardview while keeping 3D navigation and fitting independent', () => {
  const views = framing({ width: 25, height: 20 });
  const size = { width: 800, height: 600 };
  const top = views.frame('Top', size);
  const orbit = views.frame('3D', size);
  const close = { x: -100, y: -200, scale: 50 };
  const angled = { x: 100, y: 80, scale: 40 };
  views.move('Top', close);
  expect(views.frame('Boardview', size)).toEqual(close);
  expect(views.frame('3D', size)).toEqual(orbit);
  views.move('3D', angled);
  expect(views.frame('Top', size)).toEqual(close);
  expect(views.frame('3D', size)).toEqual(angled);
  views.fit('3D');
  expect(views.frame('3D', size)).toEqual(orbit);
  expect(views.frame('Boardview', size)).toEqual(close);
  views.move('Boardview', { ...close, x: 100 });

  expect(views.frame('Top', { width: 900, height: 700 })).toEqual({
    x: 150,
    y: -150,
    scale: 50,
  });

  views.fit('Top');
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
  const fit = views.frame('Top', size);
  views.move('Top', close);
  views.sync(false);
  expect(views.frame('Boardview', size)).toEqual(close);
  views.fit('Boardview');
  expect(views.frame('Top', size)).toEqual(close);
  expect(views.frame('Boardview', size)).toEqual(fit);
  const orbit = views.frame('3D', size);
  views.sync(true);
  expect(views.frame('Top', size)).toEqual(fit);
  expect(views.frame('3D', size)).toEqual(orbit);
});
