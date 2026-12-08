import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { parseSignature } from '../src/core/signature.ts';
import { readVoltmeter } from '../src/core/voltmeter.ts';
import { buckStageCircuit, buckStageValues, healthyState } from './buckStage.ts';
import type { BuckStageState } from './buckStage.ts';
import { solveOnce } from './simulation.ts';

interface Binding {
  readonly nodes: Readonly<Record<string, string>>;
  readonly states: Readonly<Record<string, BuckStageState>>;
}

const signaturesFolder = fileURLToPath(new URL('../signatures/', import.meta.url));

// Each signature names roles and states; a binding maps them onto the buck stage fixture.
const bindings: Readonly<Record<string, Binding>> = {
  buck_rail_voltmeter: {
    nodes: { rail: 'rail_sense', ground: 'ground' },
    states: {
      healthy: healthyState,
      shorted_load: { ...healthyState, loadOhms: buckStageValues.shortedLoadOhms.value },
      soft_short: { ...healthyState, loadOhms: buckStageValues.softShortOhms.value },
      no_input_supply: { ...healthyState, supplyVolts: undefined },
    },
  },
};

const bound = <A>(record: Readonly<Record<string, A>>, key: string): A => {
  const value = record[key];

  if (value === undefined) {
    throw new Error(`Nothing binds ${key} to the buck stage.`);
  }

  return value;
};

const signatures = readdirSync(signaturesFolder)
  .filter((file) => file.endsWith('.json'))
  .map((file) => {
    const input: unknown = JSON.parse(readFileSync(join(signaturesFolder, file), 'utf8'));

    const parsed = parseSignature(input).pipe(
      Effect.catch((error) => Effect.die(new Error(`${file}: ${error.message}`))),
    );

    return { file, signature: Effect.runSync(parsed) };
  });

const cases = signatures.flatMap(({ file, signature }) =>
  signature.cases.map((item) => ({ file, signature, item })),
);

describe('behavior signatures', () => {
  it('gives every signature its own id', () => {
    const ids = signatures.map(({ signature }) => signature.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every signature a case for each state its binding names', () => {
    const missing = signatures.flatMap(({ file, signature }) => {
      const states = new Set(signature.cases.map((item) => item.state));
      const boundStates = Object.keys(bindings[signature.id]?.states ?? {});

      return boundStates.filter((state) => !states.has(state)).map((state) => `${file}: ${state}`);
    });

    expect(missing).toEqual([]);
  });

  it('binds every signature, every lead role and every case state to the buck stage', () => {
    const unbound = cases.flatMap(({ file, signature, item }) => {
      const binding = bindings[signature.id];
      const roles = [signature.leads.red, signature.leads.black];
      const missingRoles = roles.filter((role) => binding?.nodes[role] === undefined);
      const isStateBound = binding?.states[item.state] !== undefined;

      return [...missingRoles, ...(isStateBound ? [] : [item.state])].map(
        (missing) => `${file}: ${missing}`,
      );
    });

    expect(signatures.length).toBeGreaterThan(0);
    expect(unbound).toEqual([]);
  });

  it.effect.each(cases)('$file reads $item.state inside its range', ({ signature, item }) =>
    Effect.gen(function* () {
      const binding = bound(bindings, signature.id);
      const state = bound(binding.states, item.state);
      const solution = yield* solveOnce(buckStageCircuit(state));

      const leads = {
        red: bound(binding.nodes, signature.leads.red),
        black: bound(binding.nodes, signature.leads.black),
      };

      const volts = readVoltmeter(solution, leads);
      const missingLead = `${leads.red} or ${leads.black} is not a node of the solution`;

      expect(solution.notes).toEqual([]);
      expect(volts, missingLead).toBeDefined();
      expect(volts).toBeGreaterThanOrEqual(item.minVolts);
      expect(volts).toBeLessThanOrEqual(item.maxVolts);
    }),
  );
});
