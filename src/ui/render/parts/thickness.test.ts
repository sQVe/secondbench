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

const drilledDepth = (name: string, size: readonly [number, number], evidence = 'drilled-fab') => {
  const [width, height] = size;
  const part = { x: 0, y: 0, angle: 0, reference: 'X1', package: name, value: '' };

  return estimateDepth(
    { kind: 'through', evidence, offsetX: 0, offset: 0, width, height },
    { ...part, pads: [], models: [], mounted: true },
  ).depth;
};

it.each([
  ['Lab:C_Disc_D4.7mm_W2.5mm_P5.00mm', [4.7, 2.5], 3.29],
  ['Lab:RV_Disc_D9mm_W4.3mm_P5mm', [4.3, 9], 6.3],
  ['Lab:C_Rect_L7.0mm_W2.5mm_P5.00mm', [7, 2.5], 8.5],
  ['Lab:C_Rect_L18.0mm_W5.0mm_P15.00mm', [5, 18], 15],
  ['Lab:R_Axial_DIN0207_L6.3mm_D2.5mm_P7.62mm_Horizontal', [6.3, 2.5], 2.5],
  ['Lab:CP_Axial_L30.0mm_D15.0mm_P35.00mm_Horizontal', [15, 30], 15],
  ['Lab:D_DO-27_P15.24mm_Horizontal', [9.52, 5.33], 5.33],
  ['Lab:D_TO-220-2_Horizontal_TabDown', [10, 15.65], undefined],
  ['Lab:Crystal_HC49-U_Vertical', [11, 4.75], 13.1],
  ['Lab:Crystal_HC49-U_Horizontal', [11, 13], 4.7],
  ['Lab:Crystal_HC49-4H_Vertical', [11, 4.75], 4.1],
  ['Lab:Crystal_HC52-U_Vertical', [8, 3.3], undefined],
  ['Lab:Crystal_HC49-US_Vertical', [11, 4.75], undefined],
  ['Lab:Crystal_HC49-US_Horizontal', [11, 13], undefined],
  ['Lab:Crystal_HC18-U_Vertical', [11, 4.75], 13.1],
  ['Lab:Oscillator_DIP-14', [20.7, 12.7], 5.9],
  ['Lab:Oscillator_DIP-140', [20.7, 12.7], undefined],
  ['Lab:R_Array_SIP9', [22.9, 2.5], 5.3],
  ['Lab:TO-92_Inline', [4.96, 4.24], 7.3],
  ['Lab:TO-92_Inline_Horizontal1', [4.96, 4.24], 3.8],
  ['Lab:TO-92L_Inline', [4.96, 4.09], 10.5],
  ['Lab:TO-92Flat', [4, 1.5], undefined],
  ['Lab:TO-126-3_Vertical', [8, 3.25], 14],
  ['Lab:TO-126-3_Horizontal_TabDown', [8, 11], undefined],
  ['Lab:TO-220-5_Vertical', [10, 4.4], 14.2],
  ['Lab:TO-220-3_Horizontal_TabUp', [10, 15.65], 4.4],
  ['Lab:TO-220F-3_Vertical', [10.2, 4.7], 19],
  ['Lab:C_Rect_L10.3mm_W4.5mm_P7.50mm', [10.3, 4.5], 10],
  ['Lab:C_Rect_L26.5mm_W7.0mm_P22.50mm', [26.5, 7], 20],
  ['Lab:C_Rect_L33.0mm_W13.0mm_P27.50mm', [33, 13], 26],
  ['Lab:C_Rect_L41.5mm_W20.0mm_P37.50mm', [41.5, 20], 44],
  ['Lab:C_Rect_L60.0mm_W20.0mm_P52.50mm', [60, 20], undefined],
  ['Lab:TO-247-3_Vertical', [15.87, 5.02], 25.3],
  ['Lab:TO-247-3_Horizontal_TabDown', [16, 21], undefined],
  ['C_Disc_D9.0mm:Board', [4.7, 2.5], undefined],
  ['Lab:Relay_SPDT', [19.6, 15.4], undefined],
] as const)('gives %s the height of its family', (name, size, height) => {
  expect(drilledDepth(name, size)).toBe(height);
});

it('takes the height of a round LED from its diameter', () => {
  const round = 'drilled-fab-round';

  expect(drilledDepth('Lab:LED_D3.0mm', [3, 3], round)).toBe(8.3);
  expect(drilledDepth('Lab:LED_D5.0mm-4', [5, 5], round)).toBe(11.6);
  expect(drilledDepth('Lab:LED_D4.0mm', [4, 4], round)).toBe(10);
  expect(drilledDepth('Lab:LED_D8.0mm', [8, 8], round)).toBe(14);
  expect(drilledDepth('Lab:LED_D10.0mm', [10, 10], 'drilled-silk-round')).toBe(16.5);
  expect(drilledDepth('Lab:LED_D6.0mm', [6, 6], round)).toBeUndefined();
  expect(drilledDepth('Lab:LED_Rectangular_W5.0mm_H5.0mm', [5, 5])).toBeUndefined();
});

it('keeps a height that the name states and leaves guessed cases alone', () => {
  expect(drilledDepth('Lab:C_Disc_D8.0mm_8x5x6mm', [8, 5])).toBe(6);
  expect(drilledDepth('Lab:C_Disc_D4.7mm', [4.7, 2.5], 'drilled-pair')).toBeUndefined();
});

const mouldedDepth = (name: string, [width, height]: readonly [number, number]) => {
  const part = { x: 0, y: 0, angle: 0, reference: 'C1', package: name, value: '' };

  return estimateDepth(
    { kind: 'capacitor', evidence: 'size-code', offsetX: 0, offset: 0, width, height },
    { ...part, pads: [], models: [], mounted: true },
  ).depth;
};

it('gives a tantalum capacitor the usual height of its case', () => {
  expect(mouldedDepth('Lab:c_tant_A', [3.2, 1.6])).toBe(1.8);
  expect(mouldedDepth('Lab:c_tant_B', [2.8, 3.5])).toBe(2.1);
  expect(mouldedDepth('Lab:c_tant_C', [6, 3.2])).toBe(2.8);
  expect(mouldedDepth('Lab:TantalC_SizeX_EIA-7343', [7.3, 4.3])).toBe(3.1);
  expect(mouldedDepth('Lab:CP_EIA-7343-20', [7.3, 4.3])).toBe(2);
  expect(mouldedDepth('Lab:CP_EIA-7343', [7.3, 4.3])).toBe(3.1);
  expect(mouldedDepth('Lab:C_1206', [3.2, 1.6])).toBeUndefined();
  expect(mouldedDepth('Lab:c_tant_E', [7.3, 6.1])).toBeUndefined();
});
