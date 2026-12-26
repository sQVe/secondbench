import { expect, it } from '@effect/vitest';

import board from '../../boards/ap3012k/board.json';
import { connectionsOf } from './connections.ts';

const placed = (reference: string, back = false) => {
  const part = (back ? board.back : board).parts.find((item) => item.reference === reference);

  if (!part) {
    throw new Error(`Missing fixture ${reference}`);
  }

  return part;
};

const shared = (reference: string, back = false) =>
  connectionsOf(board, placed(reference, back)).map(({ net, pads, others }) => ({
    net,
    pads,
    others: others.map((other) => other.reference),
  }));

it('names the parts on each side of a diode', () => {
  expect(shared('D2')).toEqual([
    { net: '5V', pads: ['1'], others: ['C2', 'J3', 'JP3', 'R1'] },
    { net: 'Net-(D2-A)', pads: ['2'], others: ['L1', 'U5'] },
  ]);
});

it('gives a part with drilled pads the same connections on both faces', () => {
  const connections = shared('J3');

  expect(connections.map(({ pads }) => pads)).toEqual([['1'], ['2'], ['3'], ['4'], ['5'], ['6']]);
  expect(shared('J3', true)).toEqual(connections);
});

it('joins nothing to a part without nets', () => {
  expect(shared('FID3')).toEqual([]);
});

it('keeps an unconnected leg separate from the connector signals', () => {
  const loose = shared('J1').find(({ pads }) => pads.includes('NC1'));

  expect(loose).toEqual({ net: 'unconnected-(J1-NC-PadNC1)', pads: ['NC1'], others: [] });
});

it('lists both diode connections in pad order without choosing one', () => {
  const diode = placed('D2');
  const reversed = { ...diode, pads: diode.pads.toReversed() };

  const parts = board.parts.map((part) => (part === diode ? reversed : part));
  const nets = connectionsOf({ ...board, parts }, reversed).map(({ net }) => net);

  expect(nets).toEqual(['5V', 'Net-(D2-A)']);
});
