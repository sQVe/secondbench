import { expect, it } from '@effect/vitest';

import board from '../../boards/ap3012k/board.json';
import { withoutParts } from './board.ts';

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
