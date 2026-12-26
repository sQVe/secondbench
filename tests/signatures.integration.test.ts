import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { readVoltmeter } from '../src/core/voltmeter.ts';
import { bindings, bound, signatures } from './signatures.ts';
import { solveOnce } from './simulation.ts';

const cases = signatures.flatMap(({ file, signature }) =>
  signature.cases.map((item) => ({ file, signature, item })),
);

const unboundNames = (items: typeof cases) =>
  items.flatMap(({ file, signature, item }) => {
    const binding = bindings[signature.id];
    const roles = [signature.leads.red, signature.leads.black];
    const missingRoles = roles.filter((role) => binding?.nodes[role] === undefined);
    const isStateBound = binding?.circuits[item.state] !== undefined;

    return [...missingRoles, ...(!isStateBound ? [item.state] : [])].map(
      (missing) => `${file}: ${missing}`,
    );
  });

describe('behavior signatures', () => {
  it('gives every signature its own id', () => {
    const ids = signatures.map(({ signature }) => signature.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every signature a case for each state its binding names', () => {
    const missing = signatures.flatMap(({ file, signature }) => {
      const states = new Set(signature.cases.map((item) => item.state));
      const boundStates = Object.keys(bindings[signature.id]?.circuits ?? {});

      return boundStates.filter((state) => !states.has(state)).map((state) => `${file}: ${state}`);
    });

    expect(missing).toEqual([]);
  });

  it('binds every signature, every lead role and every case state to the buck stage', () => {
    const buckCases = cases.filter(({ signature }) => signature.id.startsWith('buck_'));

    expect(buckCases.length).toBeGreaterThan(0);
    expect(unboundNames(buckCases)).toEqual([]);
  });

  it('binds every signature, every lead role and every case state to a circuit', () => {
    expect(signatures.length).toBeGreaterThan(0);
    expect(unboundNames(cases)).toEqual([]);
  });

  it.effect.each(cases)('$file reads $item.state inside its range', ({ signature, item }) =>
    Effect.gen(function* () {
      const binding = bound(bindings, signature.id);
      const solution = yield* solveOnce(bound(binding.circuits, item.state));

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
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
