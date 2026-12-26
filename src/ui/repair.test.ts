import { expect, it } from '@effect/vitest';

import { leadActions } from './repair.ts';

const leads = { red: 'rail', black: 'gnd' };

it('only the leads that differ are moved', () => {
  expect(leadActions(leads, leads)).toEqual([]);

  expect(leadActions(leads, { ...leads, black: null })).toEqual([
    { _tag: 'placeLead', lead: 'black', pad: null },
  ]);
});
