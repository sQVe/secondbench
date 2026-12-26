import { expect, it } from '@effect/vitest';

import type { BenchState } from '../core/bench.ts';
import { leadActions, takesActions } from './repair.ts';

const leads = { red: 'rail', black: 'gnd' };

const working: BenchState = {
  confirmed: {
    caseId: 'board/case',
    board: 'board',
    title: 'Board',
    complaint: 'It is dead.',
    sequence: 1,
    isPowered: false,
    meterMode: 'volts',
    leads,
    removedParts: [],
    fittedParts: [],
    reading: null,
    finish: null,
  },
  pending: [],
  isConnected: true,
  isClosed: false,
  problem: null,
};

it('only the leads that differ are moved', () => {
  expect(leadActions(leads, leads)).toEqual([]);

  expect(leadActions(leads, { ...leads, black: null })).toEqual([
    { _tag: 'placeLead', lead: 'black', pad: null },
  ]);

  expect(leadActions({ red: null, black: null }, leads)).toEqual([
    { _tag: 'placeLead', lead: 'red', pad: 'rail' },
    { _tag: 'placeLead', lead: 'black', pad: 'gnd' },
  ]);
});

it('a closed or repaired bench takes no more actions', () => {
  const repaired = { ...working.confirmed, finish: { _tag: 'repaired' } as const };

  expect(takesActions(working)).toBe(true);
  expect(takesActions({ ...working, isConnected: false })).toBe(true);
  expect(takesActions({ ...working, isClosed: true })).toBe(false);
  expect(takesActions({ ...working, confirmed: repaired })).toBe(false);
});
