import { expect, it } from '@effect/vitest';
import { Schema } from 'effect';

import board from '../../boards/ap3012k/board.json';
import { boardSchema, withoutParts } from './board.ts';

it('takes a part off both faces and keeps its pads', () => {
  const bare = withoutParts(board, ['J3']);

  for (const [before, after] of [
    [board.parts, bare.parts],
    [board.back.parts, bare.back.parts],
  ] as const) {
    const index = before.findIndex(({ reference }) => reference === 'J3');
    const others = before.filter((_part, other) => other !== index);

    expect(after[index]).toMatchObject({ mounted: false, models: [], pads: before[index]?.pads });
    expect(after.filter((_part, other) => other !== index)).toEqual(others);
  }
});

it('explains how to replace an old board or open a newer board', () => {
  const decode = Schema.decodeUnknownSync(boardSchema);
  const fields = Object.entries(board).filter(([key]) => key !== 'version');
  const old = Object.fromEntries(fields);

  expect(() => decode(old)).toThrow('Import the KiCad layout again');
  expect(() => decode({ ...board, version: 2 })).toThrow('Update secondbench');
  expect(decode(board).version).toBe(1);
});
