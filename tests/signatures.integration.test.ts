import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { readVoltmeter } from '../src/core/voltmeter.ts';
import { ap3012kOhms } from './ap3012k.ts';
import {
  bindings,
  bound,
  boundNames,
  fitsOhms,
  leadsOf,
  ohmsBindings,
  ohmsDirections,
  ohmsSignatures,
  signatures,
  voltsSignatures,
} from './signatures.ts';
import { buildSimulation, solveOnce } from './simulation.ts';

const cases = signatures.flatMap(({ file, signature }) =>
  signature.cases.map((item) => ({ file, signature, item })),
);

const voltsCases = voltsSignatures.flatMap(({ file, signature }) =>
  signature.cases.map((item) => ({ file, signature, item })),
);

const ohmsCases = ohmsSignatures.flatMap(({ file, signature }) =>
  signature.cases.map((item) => ({ file, signature, item })),
);

const unboundNames = (items: typeof cases) =>
  items.flatMap(({ file, signature, item }) => {
    const bindingNames = boundNames(signature.id);
    const roles = [signature.leads.red, signature.leads.black];
    const missingRoles = roles.filter((role) => !bindingNames.roles.includes(role));
    const isStateBound = bindingNames.states.includes(item.state);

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
      const states = new Set<string>(signature.cases.map((item) => item.state));
      const { states: boundStates } = boundNames(signature.id);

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

  it.effect.each(voltsCases)('$file reads $item.state inside its range', ({ signature, item }) =>
    Effect.gen(function* () {
      const binding = bound(bindings, signature.id);
      const { circuit, nodeOf } = yield* bound(binding.circuits, item.state);
      const solution = yield* solveOnce(circuit);
      const leads = leadsOf(signature.id, signature.leads, nodeOf);
      const volts = readVoltmeter(solution, leads);
      const missingLead = `${leads.red} or ${leads.black} is not a node of the solution`;

      expect(solution.notes).toEqual([]);
      expect(volts, missingLead).toBeDefined();
      expect(volts).toBeGreaterThanOrEqual(item.minVolts);
      expect(volts).toBeLessThanOrEqual(item.maxVolts);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each(ohmsCases)(
    '$file reads $item.state inside its range with the leads either way round',
    ({ signature, item }) =>
      Effect.gen(function* () {
        const simulation = yield* buildSimulation();
        const openParts = bound(bound(ohmsBindings, signature.id).openParts, item.state);

        for (const leads of ohmsDirections(signature)) {
          const ohms = yield* ap3012kOhms(simulation, openParts, leads);

          expect(fitsOhms(item, ohms), `${leads.red} to ${leads.black}: ${ohms}`).toBe(true);
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
