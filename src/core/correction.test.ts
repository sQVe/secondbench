import { expect, it } from '@effect/vitest';

import raw from '../../boards/gm702b/board.json' with { type: 'json' };
import type { Board, Part } from './board.ts';
import { correct, unpopulated } from './correction.ts';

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

it('takes the small vias that cool a chip for no legs', () => {
  const kinds = [0.3, 0.4].map((drill) => {
    const drilled = part({ pads: [pad(9, 20), pad(10, 20, drill)] });

    return correct(boardOf([drilled]), [chip]).parts[0]?.fit?.kind;
  });

  expect(kinds).toEqual(['chip', 'through']);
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

const marks = [{ dnp: true }, { dnpEvidence: 'field' as const }];

it('leaves a part that the file marks as not fitted if another has the same footprint', () => {
  for (const mark of marks) {
    const unfitted = part({ mounted: false, layout: { ...layout, ...mark } });
    const fitted = part({ footprintId: 'two', reference: 'U2' });

    expect(correct(boardOf([unfitted, fitted]), [chip]).parts[0]).toBe(unfitted);
  }
});

it('fits a part that the file marks as not fitted if the user says so', () => {
  for (const mark of marks) {
    const unfitted = part({ mounted: false, layout: { ...layout, ...mark } });
    const [found] = correct(boardOf([unfitted]), [chip]).parts;

    expect(found).toMatchObject({ mounted: true, fit: { width: 4 }, layout: { dnp: false } });
    expect(found?.layout).not.toHaveProperty('dnpEvidence');
  }
});

it('takes the mark off both faces of a part that the user fits on the other one', () => {
  const { layout: _, ...bare } = part({ mounted: false });
  const marked = part({ mounted: false, layout: { ...layout, dnp: true } });
  const { parts, back } = correct(boardOf([marked], [bare]), [{ ...chip, opposite: true }]);

  expect(parts[0]).toMatchObject({ mounted: false, layout: { dnp: false } });
  expect(back.parts[0]).toMatchObject({ mounted: true });
});

it('puts the body of a part without pads in the middle of its outline', () => {
  const courtyard = [
    [
      { x: 2, y: 1 },
      { x: 8, y: 5 },
    ],
  ];

  const display = part({ pads: [], layout: { ...layout, courtyard } });

  expect(correct(boardOf([display]), [chip]).parts[0]).toMatchObject({
    mounted: true,
    fit: { width: 4, height: 3, offsetX: 5, offset: 3 },
  });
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
  const seated = correct(boardOf([aside]), [{ ...wanted, over: 'contacts' }]).parts[0]?.fit;

  expect(kept?.offsetX).toBeCloseTo(0);
  expect(kept?.offset).toBeCloseTo(2);
  expect(seated?.offsetX).toBeCloseTo(2);
  expect(seated?.offset).toBeCloseTo(0);
});

const between = (left: number, top: number, right: number, bottom: number) => [
  { x: left, y: top },
  { x: right, y: bottom },
];

it('puts the body where the outline that the user picks lies, in the frame of each part', () => {
  const drawn = {
    ...layout,
    fabrication: [between(-6, 1, -2, 3)],
    silkscreen: { left: 4, top: -9, right: 8, bottom: -5 },
    courtyard: [between(10, 10, 20, 30)],
  };

  const parts = [part({ layout: drawn }), part({ layout: drawn, angle: 90, footprintId: 'two' })];

  const middles = (['fabrication', 'silkscreen', 'courtyard'] as const).map((over) =>
    correct(boardOf(parts), [{ ...chip, over }]).parts.map(({ fit }) =>
      [fit?.offsetX, fit?.offset].map((value) => Math.round(value ?? Number.NaN)),
    ),
  );

  expect(middles).toEqual([
    [
      [-4, 2],
      [-4, 2],
    ],
    [
      [6, -7],
      [6, -7],
    ],
    [
      [15, 20],
      [15, 20],
    ],
  ]);
});

it('closes the openings of a case that the user moves without a new size', () => {
  const openings = [{ x: -2, y: 0, width: 1, height: 1 }];

  const fit = {
    kind: 'chip',
    evidence: 'fabrication',
    width: 4,
    height: 3,
    offsetX: 0,
    offset: 0,
    openings,
  };

  const silkscreen = { left: 1, top: -1.5, right: 5, bottom: 1.5 };
  const board = boardOf([part({ fit, layout: { ...layout, silkscreen } })]);

  const [kept, moved] = [chip, { ...chip, over: 'silkscreen' as const }].map(
    (change) => correct(board, [change]).parts[0]?.fit,
  );

  expect(kept?.openings).toEqual(openings);
  expect(moved).toMatchObject({ offsetX: 3 });
  expect(moved?.openings).toBeUndefined();
});

it('keeps the usual middle of a part that lacks the picked outline', () => {
  const [found] = correct(boardOf([part({})]), [{ ...chip, over: 'silkscreen' }]).parts;

  expect(found?.fit).toMatchObject({ offsetX: 2, offset: 0 });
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

const pins = (count: number, rows = 1) =>
  Array.from({ length: count * rows }, (_, index) => ({
    ...pad(10 + (index % count) * 2.5, 20 + Math.floor(index / count) * 2.5, 1),
    id: String(index),
  }));

const header = { ...chip, kind: 'header', over: 'contacts' } as const;

const fitOf = (change: Partial<Part>, size: { width: number; height: number }) =>
  correct(boardOf([part(change)]), [{ ...header, ...size }]).parts[0]?.fit;

it('stands an upright header on its holes, along either axis', () => {
  const double = fitOf({ pads: pins(3, 2) }, { width: 7.5, height: 5 });
  const single = fitOf({ pads: pins(4), angle: 90 }, { width: 2.5, height: 10 });
  const upright = { kind: 'header', evidence: 'vertical-grid', pitch: 2.5, corrected: true };

  expect(double).toMatchObject({ ...upright, axis: 1, rows: 2 });
  expect(single).toMatchObject({ ...upright, axis: 0, rows: 1 });
});

it('keeps a header with a wider case, or one beside its holes, as a case with wires', () => {
  const courtyard = [
    [
      { x: -2, y: -1 },
      { x: 12, y: 6 },
    ],
  ];

  const bent = part({ pads: pins(4), layout: { ...layout, courtyard } });
  const { over: _over, ...loose } = header;

  const shrouded = correct(boardOf([part({ pads: pins(4) })]), [
    { ...header, width: 14, height: 9 },
  ]);

  const beside = correct(boardOf([bent]), [{ ...loose, width: 10, height: 2.5 }]);

  for (const { parts } of [shrouded, beside]) {
    expect(parts[0]?.fit).toMatchObject({ kind: 'through', type: 'header' });
  }
});

const named = (reference: string, values: Partial<Part> = {}) =>
  part({ reference, footprintId: reference, ...values });

it('keeps the kind that the name of a part gives where one footprint holds several kinds', () => {
  const answer = { ...chip, kind: 'resistor' } as const;

  const kinds = (parts: readonly Part[]) =>
    correct(boardOf(parts), [answer]).parts.map(({ fit }) => [fit?.kind, fit?.named, fit?.width]);

  const several = { pads: [pad(9, 20), pad(12, 20), pad(15, 20)] };

  expect(kinds([named('R1'), named('C1'), named('FB1'), named('D1')])).toEqual([
    ['resistor', true, 4],
    ['capacitor', true, 4],
    ['inductor', true, 4],
    ['resistor', undefined, 4],
  ]);

  expect(kinds([named('C1'), named('C2')])).toEqual([
    ['resistor', undefined, 4],
    ['resistor', undefined, 4],
  ]);

  const wired = { ...chip, kind: 'through' } as const;
  const { parts } = correct(boardOf([named('R1'), named('C1')]), [wired]);

  expect(parts.map(({ fit }) => fit?.kind)).toEqual(['through', 'through']);
  expect(kinds([named('R1'), named('C1', several)])[1]).toEqual(['resistor', undefined, 4]);
});

it('reads the names of fitted parts only, with or without a number', () => {
  const resistor = { ...chip, kind: 'resistor' } as const;
  const unfitted = named('R1', { layout: { ...layout, dnp: true } });
  const alone = correct(boardOf([named('C1'), unfitted]), [resistor]).parts;
  const unnumbered = correct(boardOf([named('C1'), named('C?')]), [resistor]).parts;

  expect(alone[0]?.fit?.kind).toBe('resistor');
  expect(unnumbered.map(({ fit }) => fit?.kind)).toEqual(['resistor', 'resistor']);
});

it('counts the contacts of a part on both faces to trust its name', () => {
  const resistor = { ...chip, kind: 'resistor' } as const;
  const { layout: _layout, ...behind } = named('C1');
  const front = [named('R1'), named('C1', { pads: [] })];

  expect(correct(boardOf(front, [behind]), [resistor]).parts[1]?.fit?.kind).toBe('capacitor');
});

it('marks what the AI says', () => {
  const guess = { ...chip, confidence: 0.6 };
  const board = boardOf([part({ reference: 'C1' }), part({ footprintId: 'two' })]);
  const [capacitor, found] = correct(board, [guess]).parts;

  expect(capacitor?.fit).toMatchObject({ kind: 'capacitor', named: true, confidence: 0.6 });
  expect(found?.fit).toMatchObject({ kind: 'chip', width: 4, confidence: 0.6 });

  const [left] = correct(board, [{ ...guess, fitted: false }]).parts;

  expect(left).toMatchObject({ mounted: false, layout: { dnpEvidence: 'ai' } });
  // The user may still answer for this part.
  expect(left && unpopulated(left)).toBe(false);
});

it('lets the user replace the answer of the AI as if it had never been there', () => {
  const fit = { kind: 'chip', evidence: 'rows', width: 9, height: 9, offsetX: 1, offset: -2 };
  const board = boardOf([part({ fit })]);
  const wrong = { ...chip, kind: 'socket', width: 30, confidence: 0.6 } as const;
  const missing = { package: 'Lab:Part', fitted: false, confidence: 0.6 } as const;

  for (const guess of [wrong, missing]) {
    expect(correct(board, [guess, chip])).toEqual(correct(board, [chip]));
  }
});
