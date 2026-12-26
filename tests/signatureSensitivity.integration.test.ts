import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { readPartModels } from '../server/bench/packs.ts';
import { parsePartModel } from '../src/core/library.ts';
import type { ModelValue } from '../src/core/library.ts';
import { readVoltmeter } from '../src/core/voltmeter.ts';
import { ap3012kCircuit, ap3012kOhms, ap3012kStates } from './ap3012k.ts';
import {
  bound,
  fitsOhms,
  leadsOf,
  ohmsBindings,
  ohmsDirections,
  ohmsSignatures,
  voltsSignatures,
} from './signatures.ts';
import { buildSimulation } from './simulation.ts';

const half = 0.5;
const double = 2;

const moved = ({ value, bounds: [lowest, highest] = [0, Infinity] }: ModelValue, factor: number) =>
  Math.min(Math.max(value * factor, lowest), highest);

// Vitest needs the estimates during collection to give each one its own test.
const reading = readPartModels().pipe(Effect.provide(NodeServices.layer));
const partModels = await Effect.runPromise(reading);

const estimates = Array.from(partModels).flatMap(([name, model]) =>
  Object.entries<ModelValue>(model.values)
    .filter(([, item]) => item.provenance === 'estimated')
    .flatMap(([field, item]) =>
      [half, double]
        .map((factor) => moved(item, factor))
        .filter((value) => value !== item.value)
        .map((value) => ({
          label: `${name} ${field} at ${value}`,
          name,
          changed: { ...model, values: { ...model.values, [field]: { ...item, value } } },
        })),
    ),
);

const boostSignatures = voltsSignatures.filter(({ signature }) =>
  signature.id.startsWith('boost_'),
);

describe('AP3012K estimates', () => {
  it.effect.each(estimates)('keeps every boost signature with $label', ({ name: part, changed }) =>
    Effect.gen(function* () {
      const models = new Map(partModels).set(part, yield* parsePartModel(changed));
      const simulation = yield* buildSimulation();
      const misses: string[] = [];

      for (const [name, state] of Object.entries(ap3012kStates)) {
        const { circuit, nodeOf } = yield* ap3012kCircuit(state, models);
        const solution = yield* simulation.solve(circuit);

        expect(solution.notes, name).toEqual([]);

        for (const { signature } of boostSignatures) {
          const item = signature.cases.find((candidate) => candidate.state === name);

          const leads = leadsOf(signature.id, signature.leads, nodeOf);
          const volts = readVoltmeter(solution, leads);

          if (item === undefined || volts === undefined) {
            misses.push(`${signature.id} ${name}: no reading`);
          } else if (volts < item.minVolts || volts > item.maxVolts) {
            misses.push(`${signature.id} ${name}: ${volts} V`);
          }
        }
      }

      expect(boostSignatures.length).toBeGreaterThan(0);
      expect(misses).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each(estimates)('keeps every ohms signature with $label', ({ name: part, changed }) =>
    Effect.gen(function* () {
      const models = new Map(partModels).set(part, yield* parsePartModel(changed));
      const simulation = yield* buildSimulation();
      const misses: string[] = [];

      for (const { signature } of ohmsSignatures) {
        const { openParts } = bound(ohmsBindings, signature.id);

        for (const item of signature.cases) {
          for (const leads of ohmsDirections(signature)) {
            const open = bound(openParts, item.state);
            const ohms = yield* ap3012kOhms(simulation, open, leads, models);

            if (!fitsOhms(item, ohms)) {
              misses.push(`${signature.id} ${item.state} from ${leads.red}: ${ohms}`);
            }
          }
        }
      }

      expect(ohmsSignatures.length).toBeGreaterThan(0);
      expect(misses).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
