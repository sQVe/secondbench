import { expect, it } from '@effect/vitest';

import raw from '../../boards/gm702b/board.json' with { type: 'json' };
import type { Board, Part } from './board.ts';
import { correct } from './correction.ts';

const pad = (x: number, y: number, drill = 0) => ({
  x,
  y,
  outline: [[{ x, y }]],
  id: `${x}/${y}`,
  number: String(x),
  net: '',
  width: 1,
  height: 1,
  drill,
});

const layout = {
  role: 'testpoint',
  dnp: false,
  excludedFromBom: false,
  fabrication: [],
  courtyard: [],
};

const part = (values: Partial<Part>): Part => ({
  footprintId: 'one',
  x: 10,
  y: 20,
  reference: 'U1',
  package: 'Lab:Part',
  value: '',
  angle: 0,
  mounted: true,
  models: [],
  layout,
  pads: [pad(9, 20), pad(15, 20)],
  ...values,
});

const boardOf = (parts: readonly Part[], back: readonly Part[] = []): Board => ({
  ...(raw as unknown as Board),
  parts,
  back: { ...(raw as unknown as Board).back, parts: back },
});

const chip = {
  package: 'Lab:Part',
  fitted: true,
  kind: 'chip',
  width: 4,
  height: 3,
  opposite: false,
} as const;

it('gives every part with that footprint the body, and leaves the others alone', () => {
  const other = part({ footprintId: 'three', package: 'Lab:Other' });
  const turned = part({ footprintId: 'two', angle: 90, pads: [pad(10, 21), pad(10, 15)] });
  const { parts } = correct(boardOf([part({}), turned, other]), [chip]);
  const body = { kind: 'chip', corrected: true, width: 4, height: 3 };

  expect(parts[0]).toMatchObject({ mounted: true, layout: { role: 'unknown' }, fit: body });
  expect(parts[0]?.fit?.offsetX).toBeCloseTo(2);
  expect(parts[1]?.fit).toMatchObject(body);
  expect(parts[1]?.fit?.offsetX).toBeCloseTo(2);
  expect(parts[1]?.fit?.offset).toBeCloseTo(0);
  expect(parts[2]).toBe(other);
});

it('keeps the middle and the shape of an estimated body of the same kind', () => {
  const fit = {
    kind: 'chip',
    evidence: 'perimeter-rows',
    width: 9,
    height: 9,
    offsetX: 1,
    offset: -2,
  };

  const [found] = correct(boardOf([part({ fit })]), [chip]).parts;

  expect(found?.fit).toEqual({ ...fit, corrected: true, width: 4, height: 3 });
});

it('keeps the openings of a case only at the size they were cut for', () => {
  const openings = [{ x: 1, y: 1, width: 1, height: 1 }];

  const body = {
    kind: 'chip',
    evidence: 'fabrication',
    width: 4,
    height: 3,
    offsetX: 0,
    offset: 0,
  };

  const board = boardOf([part({ fit: { ...body, openings } })]);

  expect(correct(board, [chip]).parts[0]?.fit).toHaveProperty('openings', openings);
  expect(correct(board, [{ ...chip, width: 5 }]).parts[0]?.fit).not.toHaveProperty('openings');
});

it('shows a drilled part as one with wires, and the rest as a case on the board', () => {
  const drilled = part({ pads: [pad(9, 20, 1)] });
  const [wired] = correct(boardOf([drilled]), [chip]).parts;
  const [unknown] = correct(boardOf([part({})]), [{ ...chip, kind: 'other' }]).parts;

  expect(wired?.fit).toMatchObject({ kind: 'through', type: 'chip', evidence: 'drilled-fab' });
  expect(unknown?.fit).toMatchObject({ kind: 'neutral', type: 'other', evidence: 'fabrication' });
});

it('takes the body off a part that is not fitted', () => {
  const fit = { kind: 'chip', evidence: 'fabrication', width: 1, height: 1, offsetX: 0, offset: 0 };
  const board = boardOf([part({ fit })]);
  const [found] = correct(board, [{ package: 'Lab:Part', fitted: false }]).parts;

  expect(found).toMatchObject({ mounted: false, layout: { dnpEvidence: 'user' } });
  expect(found).not.toHaveProperty('fit');
});

it('moves the body to the other face over the same place on the board', () => {
  const { layout: _, ...bare } = part({ angle: 180, mounted: false });
  const change = { ...chip, opposite: true };
  const moved = correct(boardOf([part({})], [bare]), [change]);

  expect(moved.parts[0]).toMatchObject({ mounted: false });
  expect(moved.back.parts[0]).toMatchObject({ mounted: true, fit: { width: 4, height: 3 } });
  expect(moved.back.parts[0]?.fit?.offsetX).toBeCloseTo(-2);

  const single = correct(boardOf([part({})]), [change]);

  expect(single.parts[0]).toMatchObject({ mounted: true, fit: { corrected: true } });
});

it('leaves a part that the file marks as not fitted', () => {
  for (const mark of [{ dnp: true }, { dnpEvidence: 'field' as const }]) {
    const unfitted = part({ mounted: false, layout: { ...layout, ...mark } });

    expect(correct(boardOf([unfitted]), [chip]).parts[0]).toBe(unfitted);
  }
});

it('brings a body back to the face of its footprint without moving it on the board', () => {
  const fit = { kind: 'chip', evidence: 'lands', width: 1, height: 1, offsetX: 3, offset: 0 };
  const { layout: _, ...far } = part({ angle: 180, fit });
  const { parts, back } = correct(boardOf([part({ mounted: false })], [far]), [chip]);

  expect(parts[0]?.fit?.offsetX).toBeCloseTo(-3);
  expect(back.parts[0]).toMatchObject({ mounted: false });
});

it('puts a body on its contacts if the user says that it stands there', () => {
  const courtyard = [
    [
      { x: -6, y: -1 },
      { x: 6, y: 5 },
    ],
  ];

  const aside = part({
    angle: 90,
    layout: { ...layout, courtyard },
    pads: [pad(10, 21), pad(10, 15)],
  });

  const wanted = { ...chip, kind: 'header', height: 2 } as const;
  const kept = correct(boardOf([aside]), [wanted]).parts[0]?.fit;
  const seated = correct(boardOf([aside]), [{ ...wanted, onContacts: true }]).parts[0]?.fit;

  expect(kept?.offsetX).toBeCloseTo(0);
  expect(kept?.offset).toBeCloseTo(2);
  expect(seated?.offsetX).toBeCloseTo(2);
  expect(seated?.offset).toBeCloseTo(0);
});

const outlined = (bottom: number) => {
  const courtyard = [
    [
      { x: -30, y: -4 },
      { x: 50, y: bottom },
    ],
  ];

  return part({ layout: { ...layout, courtyard } });
};

it('brings a case that lies far from its contacts back over them, and leaves one beside them', () => {
  const [far, beside] = [60, 12].map((bottom) => {
    const { parts } = correct(boardOf([outlined(bottom)]), [chip]);

    return parts[0]?.fit;
  });

  expect(far).toMatchObject({ offsetX: 2, offset: 0 });
  expect(beside).toMatchObject({ offsetX: 10, offset: 4 });
});
