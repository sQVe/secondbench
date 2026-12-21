import { expect, it } from '@effect/vitest';

import { cameras } from './cameras.ts';
import { framing, wheelScale } from './navigation.ts';

it('shares a panned and zoomed board location across flat and orbit cameras in both directions', () => {
  const rig = cameras();
  const shared = framing({ width: 25, height: 20 });
  const size = { width: 800, height: 600 };
  const top = shared.frame('Top', size);
  const close = { x: -100, y: -200, scale: 50 };
  shared.move(close);
  expect(shared.frame('Boardview', size)).toEqual(close);
  rig.frame(shared.frame('3D', size), size, { tilt: 0.9, turn: 1.2 });
  const center = rig.ground({ x: 400, y: 300 });
  expect(center?.x).toBeCloseTo(10);
  expect(center?.y).toBeCloseTo(10);
  shared.move({ ...close, x: 100 });
  expect(shared.frame('Top', size).x).toBe(100);

  expect(shared.frame('Boardview', { width: 900, height: 700 })).toEqual({
    x: 150,
    y: -150,
    scale: 50,
  });

  shared.fit();
  expect(shared.frame('Boardview', size)).toEqual(top);
  expect(shared.frame('3D', size).scale).toBeLessThan(top.scale);
});

it('never reverses a wheel gesture after resizing beyond the zoom limits', () => {
  expect(wheelScale(200, 10, -1)).toBe(200);
  expect(wheelScale(200, 10, 1)).toBeLessThan(200);
  expect(wheelScale(200, 10, 1)).toBeGreaterThan(100);
  expect(wheelScale(5, 20, 1)).toBe(5);
  expect(wheelScale(5, 20, -1)).toBeGreaterThan(5);
  expect(wheelScale(5, 20, -1)).toBeLessThan(10);
});
