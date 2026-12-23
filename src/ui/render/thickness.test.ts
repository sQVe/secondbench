import { expect, it } from '@effect/vitest';

import { buttonTravel, estimateDepth } from './thickness.ts';

const button = (name: string) => {
  const part = {
    x: 0,
    y: 0,
    angle: 0,
    reference: 'SW1',
    package: name,
    value: '',
    pads: [],
    models: [],
    mounted: true,
  };

  const size = { offsetX: 0, offset: 0, width: 3, height: 4 };

  return estimateDepth({ kind: 'switch', evidence: 'tactile-frame', ...size }, part);
};

it('ignores a stated height that leaves no case below the button travel', () => {
  const plain = button('Lab:Button').depth;

  expect(button('Lab:Button_3x4x1.5mm').depth).toBeCloseTo(1.5 - buttonTravel);
  expect(button('Lab:Button_3x4x0.5mm').depth).toBeCloseTo(0.1);
  expect(plain).toBeGreaterThan(1);
  expect(button('Lab:Button_3x4x0.45mm')).toMatchObject({ depth: plain });
  expect(button('Lab:Button_3x4x0.45mm').statedHeight).toBeUndefined();
});

const chipDepth = (name: string) => {
  const size = { offsetX: 0, offset: 0, width: 6.35, height: 25.4 };
  const part = { x: 0, y: 0, angle: 0, reference: 'U1', package: name, value: '' };

  return estimateDepth(
    { kind: 'through', evidence: 'inline-rows', ...size },
    { ...part, pads: [], models: [], mounted: true },
  ).depth;
};

it('gives a DIP one height under each way to write its name', () => {
  expect(chipDepth('Lab:DIP-20_W7.62mm')).toBeGreaterThan(3);
  expect(chipDepth('Lab:DIP254P762X508-20')).toBe(chipDepth('Lab:DIP-20_W7.62mm'));
  expect(chipDepth('Lab:DIP254')).toBeUndefined();
});
