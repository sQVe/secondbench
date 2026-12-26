import { expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import board from '../../boards/ap3012k/board.json';
import { boardProblem, copperAreas, parseBoard, withoutParts } from './board.ts';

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

const decode = (value: unknown) => Effect.runSync(parseBoard(value));

const problem = (input: unknown) => boardProblem(Effect.runSync(Effect.flip(parseBoard(input))));

it('distinguishes retired and newer board formats from malformed data', () => {
  const fields = Object.entries(board).filter(([key]) => key !== 'version');
  const old = Object.fromEntries(fields);

  expect(problem(old)).toBe('outdated');
  expect(problem({ ...board, version: 0 })).toBe('outdated');
  expect(problem({ ...board, version: 2 })).toBe('newer');
  expect(problem({ ...board, version: 1.5 })).toBe('malformed');
  expect(problem({ ...board, version: 2, extra: 1 })).toBe('newer');
  expect(problem({ ...board, version: 0, extra: 1 })).toBe('outdated');
  expect(problem([])).toBe('malformed');
  expect(problem({ ...board, extra: 1 })).toBe('malformed');
  expect(() => decode({ ...board, extra: 1 })).toThrow('extra');
  expect(decode(board).version).toBe(1);
});

it('rejects invalid drills, slots and copper before rendering', () => {
  const mount = { x: 1, y: 1, radius: 1 };
  const part = { ...board.parts[0], pads: [{ ...board.parts[0]?.pads[0], drill: -1 }] };
  expect(() => decode({ ...board, parts: [part] })).toThrow('drill');
  expect(() => decode({ ...board, mounts: [{ ...mount, radius: 0 }] })).toThrow('radius');
  expect(() => decode({ ...board, mounts: [{ ...mount, slot: [] }] })).toThrow('slot');
  const vias = [{ x: 1, y: 1, drill: -1, tented: false }];
  expect(() => decode({ ...board, vias })).toThrow('drill');
  expect(() => decode({ ...board, copper: ['invalid'] })).toThrow('closed copper path');
  const nets = [{ net: 'bad', copper: ['invalid'] }];
  expect(() => decode({ ...board, back: { ...board.back, nets } })).toThrow('closed copper path');
});

it('reuses parsed copper for the life of a net', () => {
  const paths = decode(board).nets[0]?.copper ?? [];
  expect(paths.length).toBeGreaterThan(0);
  expect(copperAreas(paths)).toBe(copperAreas(paths));
});
