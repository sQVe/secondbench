import { expect, it } from '@effect/vitest';
import { Schema } from 'effect';

import data from '../../../boards/gm702b/board.json';
import { boardSchema } from '../../core/board.ts';
import { evidence } from './inspection.ts';

const decode = Schema.decodeUnknownSync(boardSchema);

const marked = (population: Record<string, unknown>) => {
  const layout = {
    role: 'unknown',
    dnp: false,
    excludedFromBom: false,
    courtyard: [],
    fabrication: [],
    ...population,
  };

  const [part] = data.parts;

  return decode({ ...data, parts: [{ ...part, mounted: false, models: [], layout }] });
};

const describePart = (population: Record<string, unknown>) => {
  const board = marked(population);
  const [part] = board.parts;

  if (!part) {
    throw new Error('Missing fixture');
  }

  return evidence(board, part, false);
};

it('tells a part KiCad flags from one that only its value or field marks', () => {
  expect(describePart({ dnp: true })).toBe(' · Not populated');
  expect(describePart({ dnpEvidence: 'value' })).toBe(' · Not populated, estimated from its value');
  expect(describePart({ dnpEvidence: 'field' })).toBe(' · Not populated, estimated from its field');
  expect(describePart({ dnpEvidence: 'user' })).toBe(' · Not populated, as you said');
  expect(describePart({ dnpEvidence: 'ai' })).toBe(' · Not populated, estimated by AI');
  expect(describePart({ dnp: true, dnpEvidence: 'value' })).toBe(' · Not populated');
  expect(describePart({})).not.toContain('Not populated');
});

it('accepts no free text as the source of an estimate', () => {
  for (const dnpEvidence of ['', 'flag', 'DNP: yes', true, null]) {
    expect(() => marked({ dnpEvidence })).toThrow(/dnpEvidence/u);
  }
});

it.each([
  ['model', 'Estimated mounting side from its 3D model'],
  ['hat', 'Estimated mounting side from the Raspberry Pi HAT layout'],
  ['lands', 'Estimated mounting side from its lands'],
])('says that the mounting side comes from: %s', (estimatedSide, note) => {
  const [part] = data.parts;
  const moved = { ...part, mounted: true, models: [], estimatedSide };
  const board = decode({ ...data, parts: [moved] });
  const [seen] = board.parts;

  expect(seen && evidence(board, seen, false)).toContain(note);

  expect(() => decode({ ...data, parts: [{ ...moved, estimatedSide: 'guess' }] })).toThrow(
    /estimatedSide/u,
  );
});

const describeChip = (reference: string, kind: string) => {
  const layout = {
    role: 'unknown',
    dnp: false,
    excludedFromBom: false,
    courtyard: [],
    fabrication: [],
  };

  const fit = { kind, evidence: 'size-code', width: 1.6, height: 0.8, offset: 0, offsetX: 0 };
  const [first] = data.parts;
  const chip = { ...first, reference, package: 'Lab', mounted: true, models: [], layout };
  const board = decode({ ...data, parts: [{ ...chip, fit: { ...fit, axis: 0 } }] });
  const [part] = board.parts;

  return part ? evidence(board, part, false) : '';
};

it('calls the finish of a fuse by its own name', () => {
  expect(describeChip('F7', 'resistor')).toContain('Estimated fuse finish');
  expect(describeChip('R7', 'resistor')).toContain('Estimated resistor finish');
  expect(describeChip('FB7', 'inductor')).toContain('Estimated inductor finish');
});

const describeTyped = (
  kind: string,
  type: string,
  change: { corrected?: true; confidence?: number; kindSeen?: true; named?: true } = {},
) => {
  const size = { width: 1.6, height: 2.8, offset: 0, offsetX: 0 };
  const fit = { kind, type, evidence: 'case-frame', ...size, ...change };
  const [first] = data.parts;
  const part = { ...first, reference: 'J7', package: 'Lab', mounted: true, models: [], fit };
  const board = decode({ ...data, parts: [part] });
  const [found] = board.parts;

  return found ? evidence(board, found, false) : '';
};

it('names the estimated type of a part that keeps a plain shape', () => {
  expect(describeTyped('through', 'socket')).toContain('Estimated type socket');
  expect(describeTyped('neutral', 'led')).toContain('Estimated type LED');
});

it('says when the user gave the kind and size, and does not call the kind an estimate', () => {
  const note = describeTyped('through', 'socket', { corrected: true });

  expect(note).toContain('Kind and size from you');
  expect(note).not.toContain('Estimated type');
});

it('says when the kind of a corrected part comes from its name', () => {
  const note = describeTyped('capacitor', 'capacitor', { corrected: true, named: true });

  expect(note).toContain("Kind from the part's name, size from you");
});

it('says when the kind and size come from the AI', () => {
  const guess = { corrected: true, confidence: 0.7 } as const;
  const named = describeTyped('capacitor', 'capacitor', { ...guess, named: true });

  expect(describeTyped('chip', 'chip', guess)).toContain('Kind and size estimated by AI');
  expect(named).toContain("Kind from the part's name, size estimated by AI");

  expect(describeTyped('chip', 'chip', guess)).toContain('by AI, but it was unsure');
  expect(describeTyped('chip', 'chip', { ...guess, confidence: 0.9 })).not.toContain('unsure');
  expect(describeTyped('chip', 'chip', { corrected: true })).not.toContain('unsure');

  expect(describeTyped('header', 'header', { ...guess, kindSeen: true })).toContain(
    'Kind from you, size estimated by AI',
  );
});

const socket = {
  x: 5,
  y: 5,
  reference: 'J1',
  footprintId: 'socket',
  package: 'Lab',
  value: '',
  angle: 0,
  mounted: false,
  models: [],
  pads: [
    { id: 'pin', number: '1', net: 'RX', x: 5, y: 5, width: 2, height: 2, drill: 1, outline: [] },
  ],
};

const assembledAs = (population: Record<string, unknown>) => ({
  ...socket,
  layout: {
    role: 'unknown',
    dnp: false,
    excludedFromBom: false,
    courtyard: [],
    fabrication: [],
    ...population,
  },
});

/** Describe one part from the front and then from the back, with other parts on the face behind it. */
const fromEachFace = (part: typeof socket, behind: readonly (typeof socket)[]) =>
  [false, true].map((back) => {
    const [parts, rear] = back ? [behind, [part]] : [[part], behind];
    const board = decode({ ...data, markings: [], parts, back: { ...data.back, parts: rear } });
    const [seen] = back ? board.back.parts : board.parts;

    return seen && evidence(board, seen, back);
  });

it('gives the same reason for an absent part from either face', () => {
  for (const [population, text] of [
    [{ dnp: true }, ' · Not populated'],
    [{ dnpEvidence: 'value' }, ' · Not populated, estimated from its value'],
    [{ dnpEvidence: 'field' }, ' · Not populated, estimated from its field'],
    [{}, ''],
  ] as const) {
    expect(fromEachFace(socket, [assembledAs(population)])).toEqual([text, text]);
  }
});

it('makes no claim about a pad whose owner on the other face is unclear', () => {
  const owner = assembledAs({ dnp: true });

  const unclear = [
    [],
    [socket],
    [owner, owner],
    [{ ...owner, footprintId: 'neighbour' }],
    [{ ...owner, reference: 'X9' }],
    [{ ...owner, x: 6 }],
    [{ ...owner, y: 6 }],
    [{ ...owner, pads: owner.pads.map((pad) => ({ ...pad, id: 'other' })) }],
  ];

  for (const behind of unclear) {
    expect(fromEachFace(socket, behind)).toEqual(['', '']);
  }

  const own = ' · Not populated, estimated from its field';

  expect(fromEachFace(assembledAs({ dnpEvidence: 'field' }), [owner])).toEqual([own, own]);
});

it('keeps the notices of a footprint whose body sits on the other face', () => {
  const owner = { ...assembledAs({ excludedFromBom: true }), modelFallback: true };
  const fit = { kind: 'chip', evidence: 'opposite-paste', axis: 0 };
  const size = { width: 1.6, height: 0.8, offset: 0, offsetX: 0 };
  const moved = { ...socket, mounted: true, fit: { ...fit, ...size } };

  for (const text of fromEachFace(moved, [owner])) {
    expect(text).toContain('Estimated mounting side from paste');
    expect(text).toContain('Excluded from BOM');
    expect(text).toContain('Model unavailable');
  }

  expect(fromEachFace(socket, [owner])).toEqual(['', '']);
});
