import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { parseSignature } from './signature.ts';

const signature = {
  id: 'buck_rail_voltmeter',
  faultClass: 'A buck rail that is shorted or has no input.',
  instrument: 'voltmeter',
  leads: { red: 'rail', black: 'ground' },
  preconditions: ['The board is powered.'],
  competingExplanation: 'A buck that is not enabled also leaves its rail at 0 V.',
  cueMoves: 'A short that draws less than the current limit leaves the rail in regulation.',
  sources: [
    {
      title: 'How to find short circuits',
      url: 'https://repair.wiki/w/How_to_find_short_circuits',
      paraphrase: 'A rail near 0 V on a powered board points at a short.',
    },
  ],
  cases: [
    {
      state: 'healthy',
      condition: 'The rail is in regulation.',
      minVolts: 3.135,
      maxVolts: 3.465,
    },
    { state: 'shorted_load', condition: 'The load is shorted.', minVolts: 0, maxVolts: 0.5 },
  ],
};

const withField = (fields: Record<string, unknown>) => ({ ...signature, ...fields });

const withCase = (fields: Record<string, unknown>) =>
  withField({ cases: [...signature.cases, { ...signature.cases[1], state: 'other', ...fields }] });

describe('parseSignature', () => {
  it.effect('accepts a signature with its sources and cases', () =>
    Effect.gen(function* () {
      const parsed = yield* parseSignature(signature);

      expect(parsed.cases.map((item) => item.state)).toEqual(['healthy', 'shorted_load']);
    }),
  );

  it.effect.each([
    ['no sources', withField({ sources: [] }), 'Missing key\n  at ["sources"][0]'],
    ['no cases', withField({ cases: [] }), 'Missing key\n  at ["cases"][0]'],
    ['an empty precondition', withField({ preconditions: [''] }), 'at least 1'],
    [
      'a source that is not https',
      withField({
        sources: [{ ...signature.sources[0], url: 'http://repair.wiki' }],
      }),
      'Expected a string matching the RegExp',
    ],
    ['two cases for one state', withCase({ state: 'healthy' }), 'Each case needs its own state.'],
    [
      'a case whose range is upside down',
      withCase({ minVolts: 1, maxVolts: 0 }),
      'A case range needs its minimum at or below its maximum.',
    ],
    [
      'an instrument it does not know',
      withField({ instrument: 'scope' }),
      '"instrument": "voltmeter"',
    ],
    [
      'an ohms case whose range is upside down',
      withField({
        instrument: 'ohmmeter',
        cases: [{ state: 'healthy', condition: 'Good.', minOhms: 2, maxOhms: 1 }],
      }),
      'A case range needs its minimum at or below its maximum.',
    ],
    [
      'an ohms case that is given in volts',
      withField({ instrument: 'ohmmeter' }),
      'at ["cases"][0]["minOhms"]',
    ],
    [
      'both leads on one role',
      withField({ leads: { red: 'rail', black: 'rail' } }),
      'The two leads need different roles.',
    ],
  ] as const)('rejects a signature with %s', ([, input, reason]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(parseSignature(input));

      expect(error.message).toContain(reason);
    }),
  );
});
