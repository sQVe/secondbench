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
