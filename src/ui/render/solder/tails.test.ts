import { expect, it } from '@effect/vitest';

import type { Board, Part } from '../../../core/board.ts';
import { boardFace } from '../../../core/board.ts';
import { bench, fitted, onBoard } from '../fixtures/bench.ts';
import { probed } from '../fixtures/probed.ts';
import { evidence } from '../inspection.ts';
import { populate } from '../surface.ts';
import { estimatedTails } from './tails.ts';

const holes = [
  { number: '1', x: -2, y: 0, drill: 1 },
  { number: '2', x: 2, y: 0, drill: 1 },
];

const drawn = { kind: 'through', evidence: 'drilled-fab' };

const jack = (part: Partial<Part> = {}, lands: Parameters<typeof fitted>[1] = holes, fit = {}) =>
  fitted({ reference: 'J1', ...part }, lands, { ...drawn, ...fit });

const tailed = (board: Board, back: boolean) =>
  estimatedTails(boardFace(board, back).parts, boardFace(board, !back).parts);

const numbers = (board: Board, back = true) => tailed(board, back).map(({ pad }) => pad.number);

it('brings a lead through each hole on the face away from its part', () => {
  for (const back of [false, true]) {
    const board = bench([jack()], back);

    expect(numbers(board, !back)).toEqual(['1', '2']);
    expect(numbers(board, back)).toEqual([]);
  }
});

it('reads its own contact on the lead and on the solder around it', () => {
  const spots = [
    { x: -2, y: 0 },
    { x: -1.58, y: 0 },
    { x: -2, y: 0.45 },
    { x: -1.4, y: 0 },
  ];

  for (const angle of [0, 90, 215]) {
    for (const back of [false, true]) {
      const part = jack({ angle });
      const points = spots.map((spot) => onBoard(part, spot));

      expect(probed(bench([part], back), !back, points)).toEqual(spots.map(() => 'J1.0'));
    }
  }
});

it('solders each lead on the face where it comes out', () => {
  const board = bench([jack()]);
  const rear = populate(boardFace(board, true), true, board.parts);

  expect(rear.inferred.map(({ profile, post }) => [profile, post !== undefined])).toEqual([
    ['barrel', true],
    ['barrel', true],
  ]);

  rear.dispose();
});

it('turns a flat lead along its slot', () => {
  const slot = [
    { x: 29.7, y: 29 },
    { x: 30.3, y: 29 },
    { x: 30.3, y: 31 },
    { x: 29.7, y: 31 },
  ];

  const part = jack({ x: 30, y: 30 }, [
    { number: '1', x: 0, y: 0, drill: 0.6, width: 2, height: 3 },
  ]);

  const pads = part.pads.map((pad) => Object.assign({}, pad, { slot }));
  const slotted = { ...part, pads };
  const [tail] = tailed(bench([slotted]), true);

  expect(tail?.width).toBeCloseTo(0.6 * Math.SQRT1_2);
  expect(tail?.breadth).toBeCloseTo(1.4 + 0.6 * Math.SQRT1_2);
  expect(Math.abs(Math.sin(tail?.turn ?? 0))).toBeCloseTo(1);
});

it('leaves a hole open if nothing shows that a lead fills it', () => {
  const land = { number: '1', x: 0, y: 3 };
  const screw = { number: 'MP', x: 0, y: 3, drill: 3.2, width: 5, height: 5 };

  expect(numbers(bench([jack({ mounted: false })]))).toEqual([]);
  expect(numbers(bench([jack({ models: ['published'] })]))).toEqual([]);
  expect(numbers(bench([jack({}, [...holes, land])]))).toEqual(['2']);
  expect(numbers(bench([jack({}, [...holes, screw])]))).toEqual(['1', '2']);
  expect(numbers(bench([jack({}, [{ number: '', x: 0, y: 0, drill: 1 }])]))).toEqual([]);
});

it('leaves a hole open if the other face has a land for the same contact', () => {
  const board = bench([jack()]);

  const parts = board.back.parts.map((part) => {
    const [first] = part.pads;

    return first
      ? { ...part, pads: [...part.pads, { ...first, id: 'land', x: 5, drill: 0 }] }
      : part;
  });

  expect(numbers({ ...board, back: { ...board.back, parts } })).toEqual(['2']);
});

it('leaves out a lead that would enter the body of another part', () => {
  const board = bench([jack()]);
  const at = onBoard(jack(), { x: -2, y: 0 });
  const other = fitted({ reference: 'U2', ...at }, [], { width: 1.5, height: 1.5 });
  const parts = [...board.back.parts, other];

  expect(numbers({ ...board, back: { ...board.back, parts } })).toEqual(['2']);
});

it('calls the leads an estimate on the face where they come out', () => {
  const board = bench([jack()]);
  const [part] = board.back.parts;

  expect(part && evidence(board, part, true)).toContain('Estimated leads');
});

it('sets a lead in the middle of a slot that lies beside the middle of its pad', () => {
  const slot = [
    { x: 30, y: 29.7 },
    { x: 32, y: 29.7 },
    { x: 32, y: 30.3 },
    { x: 30, y: 30.3 },
  ];

  const lands = [{ number: '1', x: 0, y: 0, drill: 0.6, width: 5, height: 2 }];
  const part = jack({ x: 30, y: 30 }, lands);
  const pads = part.pads.map((pad) => Object.assign({}, pad, { slot }));
  const board = bench([{ ...part, pads }]);

  expect(tailed(board, true)[0]?.center.x).toBeCloseTo(31);
  expect(probed(board, true, [{ x: 31.7, y: 30 }])).toEqual(['J1.0']);
});

it('leaves a hole open if its land is under the mask', () => {
  const part = jack();
  const [first] = part.pads;
  const copperOnly = first ? [{ ...first, id: 'masked', drill: 0, exposed: [] }] : [];

  expect(numbers(bench([{ ...part, copperOnly }]))).toEqual(['2']);
});

it('leaves out a lead that would enter the header under a raised module', () => {
  const board = bench([jack()]);
  const at = onBoard(jack(), { x: -2, y: 0 });
  const seat = { kind: 'header', evidence: 'vertical-grid', offset: 0, offsetX: 0, axis: 0 };

  const raised = fitted({ reference: 'A1', ...at }, [], {
    kind: 'through',
    evidence: 'raised-board',
    rise: 8,
    width: 20,
    height: 20,
    seat: { ...seat, width: 2, height: 2, depth: 2.54, rows: 1, pitch: 2.54 },
  });

  const parts = [...board.back.parts, raised];

  expect(numbers({ ...board, back: { ...board.back, parts } })).toEqual(['2']);
});

it('reads each of two parts that share a reference', () => {
  const near = jack({ x: 20 });
  const far = jack({ x: 40 });
  const pads = far.pads.map((pad) => Object.assign({}, pad, { id: 'far ' + pad.id }));
  const board = bench([near, { ...far, pads }]);
  const points = [near, far].map((part) => onBoard(part, { x: -2, y: 0 }));

  expect(probed(board, true, points)).toEqual(['J1.0', 'far J1.0']);
});
