import { expect, it } from '@effect/vitest';
import { Schema } from 'effect';

import { decodeStep } from './stepData.ts';

const triangle = (vertices: number, last: number) => {
  const values = new Uint32Array([0, 1, last]);
  const buffer = new Uint8Array(values.buffer);

  return {
    file: 'fixture',
    positions: btoa('\0'.repeat(vertices * 12)),
    normals: btoa('\0'.repeat(vertices * 3)),
    indices: btoa(String.fromCharCode(...buffer)),
    colors: btoa('\0'.repeat(vertices * 3)),
    terminalFinish: '',
    terminalMaxZ: null,
  };
};

it('preserves wide indices at the primitive restart boundary and rejects overflow', () => {
  const data = decodeStep(triangle(65536, 65535), false);
  expect(data.indices).toEqual(new Uint32Array([0, 1, 65535]));
  expect(() => decodeStep(triangle(3, 65536), false)).toThrow(RangeError);
});

it.prop(
  'uses source RGB for contacts even when every display color is replaced',
  { color: Schema.Int, back: Schema.Boolean },
  ({ color, back }) => {
    const source = new Uint8Array([color, color >> 8, color >> 16]);
    const rgb = String.fromCharCode(...source);
    const finish = Array.from(source, (byte) => byte.toString(16).padStart(2, '0')).join('');

    const asset = {
      ...triangle(3, 2),
      colors: btoa(rgb.repeat(3)),
      estimatedColors: btoa('\0'.repeat(9)),
      terminalFinish: finish,
    };

    const data = decodeStep(asset, back);
    expect(data.terminals).toEqual(new Uint8Array([1, 1, 1]));
    expect(data.colors).toEqual(new Uint8Array(9));
    const unclassified = decodeStep({ ...asset, terminalFinish: '' }, back);
    expect(unclassified.terminals).toEqual(new Uint8Array(3));
  },
);

it('mirrors both signed encodings of a negative unit normal without overflow', () => {
  const normals = btoa(String.fromCharCode(128, 0, 0, 129, 0, 0, 127, 0, 0));
  const asset = { ...triangle(3, 2), normals };
  const data = decodeStep(asset, true);
  expect(data.normals).toEqual(new Int8Array([127, 0, 0, 127, 0, 0, -127, 0, 0]));
});
