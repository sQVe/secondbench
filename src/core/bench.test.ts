import { expect, it } from '@effect/vitest';

import type { Action, PlayerBench } from './api.ts';
import { applyPending, meterDisplay, newerBench } from './bench.ts';
import type { BenchState } from './bench.ts';

const leads = { red: 'rail', black: 'gnd' };

const bench: PlayerBench = {
  caseId: 'board/case',
  board: 'board',
  title: 'A case',
  complaint: 'It does not work.',
  sequence: 4,
  isPowered: true,
  leads,
  meterMode: 'volts',
  removedParts: ['C1'],
  fittedParts: ['L1'],
  reading: { _tag: 'volts', volts: 2.83 },
  finish: { _tag: 'boardFails' },
};

const settled: BenchState = {
  confirmed: bench,
  pending: [],
  isConnected: true,
  isClosed: false,
  problem: null,
};

const sending = (...actions: readonly Action[]): BenchState => ({
  ...settled,
  pending: actions.map((action, index) => ({ id: `${index}`, action })),
});

it('shows every sent command before the server confirms it', () => {
  const state = sending(
    { _tag: 'switchPower', on: false },
    { _tag: 'placeLead', lead: 'red', pad: null },
    { _tag: 'fitPart', part: 'C1' },
    { _tag: 'removePart', part: 'L1' },
  );

  expect(applyPending(state)).toEqual({
    ...bench,
    isPowered: false,
    leads: { red: null, black: 'gnd' },
    removedParts: ['L1'],
    fittedParts: ['C1'],
    reading: null,
    finish: null,
  });

  expect(applyPending(settled)).toBe(bench);
});

it('lists a part once when it is removed twice', () => {
  const remove = { _tag: 'removePart', part: 'L1' } as const;

  expect(applyPending(sending(remove, remove)).removedParts).toEqual(['C1', 'L1']);
});

it('shows a new meter mode at once', () => {
  const next = applyPending(sending({ _tag: 'setMeter', mode: 'ohms' }));

  expect(next).toMatchObject({ meterMode: 'ohms', reading: null });
});

it('hides the last result while it checks again', () => {
  const next = applyPending(sending({ _tag: 'finish' }));

  expect(next).toEqual({ ...bench, reading: null, finish: null });
});

it('keeps the newer bench when an answer arrives late', () => {
  const older = { ...bench, sequence: 3 };

  expect(newerBench(bench, older)).toBe(bench);
  expect(newerBench(older, bench)).toBe(bench);
});

it.each([
  ['a confirmed reading', settled, leads, { _tag: 'volts', volts: 2.83 }],
  ['a check of the repair', sending({ _tag: 'finish' }), leads, { _tag: 'volts', volts: 2.83 }],
  ['a command on its way', sending({ _tag: 'switchPower', on: false }), leads, { _tag: 'pending' }],
  ['a lost link', { ...settled, isConnected: false }, leads, { _tag: 'pending' }],
  ['a closed bench', { ...settled, isClosed: true }, leads, { _tag: 'blank' }],
  ['a lead in the air', settled, { red: null, black: 'gnd' }, { _tag: 'blank' }],
  [
    'a lead that the server has elsewhere',
    settled,
    { red: 'coil', black: 'gnd' },
    { _tag: 'blank' },
  ],
  [
    'a mode change on its way',
    sending({ _tag: 'setMeter', mode: 'ohms' }),
    leads,
    { _tag: 'pending' },
  ],
  [
    'a resistance under power',
    { ...settled, confirmed: { ...bench, reading: { _tag: 'ohms', ohms: null } } },
    leads,
    { _tag: 'blank' },
  ],
  [
    'leads without a connection',
    { ...settled, confirmed: { ...bench, reading: { _tag: 'ohms', ohms: 'open' } } },
    leads,
    { _tag: 'ohms', ohms: 'open' },
  ],
  [
    'metal that nothing holds at a voltage',
    { ...settled, confirmed: { ...bench, reading: { _tag: 'volts', volts: null } } },
    leads,
    { _tag: 'blank' },
  ],
] as const)('the meter handles %s', (_name, state, shown, display) => {
  expect(meterDisplay(state, shown)).toEqual(display);
});
