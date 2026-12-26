import { expect, it } from '@effect/vitest';

import board from '../../boards/ap3012k/board.json';
import { connectionsOf, netAt } from './connections.ts';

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

const connector = placed('J1');
const loose = connector.pads.find((pad) => pad.number === 'NC1');

if (!loose) {
  throw new Error('Missing fixture');
}

it('keeps the unconnected net when NC1 is selected directly', () => {
  const { x, y, id } = loose;

  expect(netAt(board, connector, { x, y, padId: id })).toBe(loose.net);
});

it('selects SCL as the closest connected pad when inspecting the body at NC1', () => {
  const { x, y } = loose;

  expect(netAt(board, connector, { x, y, padId: null })).toBe('SCL');
});

it('takes the net of the pad, or of the closest pad under a body', () => {
  const diode = placed('D2');
  const [cathode, anode] = diode.pads;

  if (!cathode || !anode) {
    throw new Error('Missing fixture');
  }

  const share = 0.4;
  const x = cathode.x + (anode.x - cathode.x) * share;
  const y = cathode.y + (anode.y - cathode.y) * share;

  expect(netAt(board, diode, { x, y, padId: anode.id })).toBe('Net-(D2-A)');
  expect(netAt(board, diode, { x, y, padId: null })).toBe('5V');
  expect(netAt(board, placed('FID3'), { x, y, padId: null })).toBe('');
});
