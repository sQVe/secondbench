import { describe, expect, it } from '@effect/vitest';
import { Effect, Result } from 'effect';

import type { Action, Reading } from './api.ts';
import {
  boardStateOf,
  decide,
  foldSession,
  judgeBoard,
  judgeEvidence,
  parseRepairCase,
  projectSession,
} from './session.ts';
import type { RepairCase, SessionEvent } from './session.ts';

const repair: RepairCase = {
  title: 'No 5 V',
  complaint: 'Nothing works.',
  supplyVolts: 3.3,
  openParts: ['L1'],
  goal: { net: '5V', ground: 'GND', minVolts: 4.75, maxVolts: 5.25 },
};

const limits = {
  pads: new Set(['rail', 'rail-2', 'gnd', 'coil']),
  reworkableParts: new Set(['L1', 'C1']),
};

const nodes = { goal: 'net_1', ground: 'ground' };

const nodeOf = (pad: string) =>
  new Map([
    ['rail', nodes.goal],
    ['rail-2', nodes.goal],
    ['gnd', nodes.ground],
    ['coil', 'net_2'],
  ]).get(pad);

const powerOn: SessionEvent = { _tag: 'powerSwitched', on: true };
const powerOff: SessionEvent = { _tag: 'powerSwitched', on: false };

const placed = (red: string, black: string): readonly SessionEvent[] => [
  { _tag: 'leadPlaced', lead: 'red', pad: red },
  { _tag: 'leadPlaced', lead: 'black', pad: black },
];

const read = (volts: number | null): SessionEvent => ({
  _tag: 'readingTaken',
  reading: { _tag: 'volts', volts },
});

const readOhms = (ohms: Extract<Reading, { _tag: 'ohms' }>['ohms']): SessionEvent => ({
  _tag: 'readingTaken',
  reading: { _tag: 'ohms', ohms },
});

const replaced = (part: string): readonly SessionEvent[] => [
  { _tag: 'partRemoved', part },
  { _tag: 'partFitted', part },
];

const evidenceOf = (events: readonly SessionEvent[]) =>
  judgeEvidence(foldSession(events), repair, nodes, nodeOf);

describe('parseRepairCase', () => {
  it.effect('rejects a goal that no reading can meet', () =>
    Effect.gen(function* () {
      const goal = { ...repair.goal, minVolts: 6 };
      const error = yield* Effect.flip(parseRepairCase({ ...repair, goal }));

      expect(error.message).toContain('A goal needs its minimum at or below its maximum.');
    }),
  );
});

describe('decide', () => {
  it.each<[string, readonly SessionEvent[], Exclude<Action, { _tag: 'finish' }>, string]>([
    [
      'a lead on a pad that the layout lacks',
      [],
      { _tag: 'placeLead', lead: 'red', pad: 'x' },
      'noSuchPad',
    ],
    ['removing a part without a model', [], { _tag: 'removePart', part: 'J1' }, 'notReworkable'],
    ['removing a part under power', [powerOn], { _tag: 'removePart', part: 'L1' }, 'powerOn'],
    [
      'fitting a part under power',
      [{ _tag: 'partRemoved', part: 'L1' }, powerOn],
      { _tag: 'fitPart', part: 'L1' },
      'powerOn',
    ],
    [
      'removing a part twice',
      [{ _tag: 'partRemoved', part: 'L1' }],
      { _tag: 'removePart', part: 'L1' },
      'partMissing',
    ],
    ['fitting a part in a full place', [], { _tag: 'fitPart', part: 'L1' }, 'partPresent'],
  ])('refuses %s', (_, events, action, reason) => {
    expect(decide(foldSession(events), action, limits)).toEqual(Result.fail(reason));
  });
});

const openAfter = (events: readonly SessionEvent[]) =>
  Array.from(boardStateOf(foldSession(events), repair).openParts);

describe('boardStateOf', () => {
  it('keeps the fault until a new part replaces the faulty one', () => {
    expect(openAfter([])).toEqual(['L1']);
    expect(openAfter(replaced('C1'))).toEqual(['L1']);
    expect(openAfter([{ _tag: 'partRemoved', part: 'C1' }])).toEqual(['C1', 'L1']);
    expect(openAfter(replaced('L1'))).toEqual([]);
  });

  it('supplies the board only while the power is on', () => {
    expect(boardStateOf(foldSession([]), repair).supplyVolts).toBeUndefined();
    expect(boardStateOf(foldSession([powerOn]), repair).supplyVolts).toBe(3.3);
    expect(boardStateOf(foldSession([powerOn, powerOff]), repair).supplyVolts).toBeUndefined();
  });
});

describe('judgeEvidence', () => {
  it.each([
    ['the goal net', placed('rail', 'gnd'), 5.04],
    ['another pad of the goal net', placed('rail-2', 'gnd'), 5.04],
    ['swapped leads', placed('gnd', 'rail'), -5.04],
  ])('accepts a reading on %s', (_, leads, volts) => {
    expect(evidenceOf([powerOn, ...leads, read(volts)])).toBeUndefined();
  });

  it.each([
    ['without any reading', [], []],
    ['with the power off', [...placed('rail', 'gnd'), read(0)], [['powerOff']]],
    [
      'from before a repair',
      [powerOn, ...placed('rail', 'gnd'), read(5.04), powerOff, ...replaced('L1')],
      [['beforeRework']],
    ],
    ['on other contacts', [powerOn, ...placed('coil', 'gnd'), read(5.04)], [['otherContacts']]],
    ['outside the goal', [powerOn, ...placed('rail', 'gnd'), read(2.83)], [['outsideGoal']]],
    [
      'with the wrong sign for its leads',
      [powerOn, ...placed('gnd', 'rail'), read(5.04)],
      [['outsideGoal']],
    ],
    [
      'in ohms with the power off',
      [...placed('rail', 'gnd'), readOhms(5.04)],
      [['notVolts', 'powerOff']],
    ],
    ['in ohms under power', [powerOn, ...placed('rail', 'gnd'), readOhms(5.04)], [['notVolts']]],
    [
      'in ohms with swapped leads',
      [powerOn, ...placed('gnd', 'rail'), readOhms(5)],
      [['notVolts']],
    ],
    ['of floating metal', [powerOn, ...placed('rail', 'gnd'), read(null)], [['outsideGoal']]],
  ])('explains evidence %s', (_, events, shortfalls) => {
    const explained = evidenceOf(events)?.readings.map((item) => item.shortfalls);

    expect(explained).toEqual(shortfalls);
  });

  it('shows only the ten latest readings', () => {
    const taken = Array.from({ length: 12 }, (_, index) => read(index / 10));
    const readings = evidenceOf([powerOn, ...placed('rail', 'gnd'), ...taken])?.readings;

    expect(readings).toHaveLength(10);
    expect(readings?.at(-1)?.reading).toEqual({ _tag: 'volts', volts: 1.1 });
  });
});

describe('judgeBoard', () => {
  it.each([
    ['repaired', replaced('L1'), 5.04],
    ['boardFails', replaced('C1'), 2.83],
    ['boardFails', [...replaced('L1'), { _tag: 'partRemoved', part: 'C1' }], 5.04],
    ['boardFails', replaced('L1'), undefined],
  ] as const)('answers %s after %j at %s volts', (outcome, events, volts) => {
    expect(judgeBoard(foldSession(events), repair, volts)).toEqual({ _tag: outcome });
  });
});

describe('projectSession', () => {
  it('drops a reading as soon as the bench changes', () => {
    const place = { caseId: 'a/b', board: 'a', sequence: 4 };
    const events = [powerOn, ...placed('rail', 'gnd'), read(2.83)];

    const readingAfter = (more: readonly SessionEvent[]) =>
      projectSession(foldSession([...events, ...more]), repair, place).reading;

    expect(readingAfter([])).toEqual({ _tag: 'volts', volts: 2.83 });
    expect(readingAfter([powerOff])).toBeNull();
    expect(readingAfter([{ _tag: 'meterSet', mode: 'ohms' }])).toBeNull();
  });
});
