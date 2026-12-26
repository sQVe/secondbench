import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { parsePartModel } from '../src/core/library.ts';
import type { ModelValue } from '../src/core/library.ts';
import { readVoltmeter } from '../src/core/voltmeter.ts';
import { ap3012k, ap3012kCircuit, ap3012kStates } from './ap3012k.ts';
import { bindings, bound, signatures } from './signatures.ts';
import { buildSimulation } from './simulation.ts';

const half = 0.5;
const double = 2;

const moved = ({ value, bounds: [lowest, highest] = [0, Infinity] }: ModelValue, factor: number) =>
  Math.min(Math.max(value * factor, lowest), highest);

const estimates = Array.from(ap3012k.models).flatMap(([name, model]) =>
  Object.entries<ModelValue>(model.values)
    .filter(([, item]) => item.provenance === 'estimated')
    .flatMap(([field, item]) =>
      [half, double].map((factor) => {
        const value = moved(item, factor);
        const values = { ...model.values, [field]: { ...item, value } };
        const changed = Effect.runSync(parsePartModel({ ...model, values }));

        return {
          label: `${name} ${field} at ${value}`,
          models: new Map(ap3012k.models).set(name, changed),
        };
      }),
    ),
);

const boostSignatures = signatures.filter(({ signature }) => signature.id.startsWith('boost_'));

describe('AP3012K estimates', () => {
  it.effect.each(estimates)('keeps every boost signature with $label', ({ models }) =>
    Effect.gen(function* () {
      const simulation = yield* buildSimulation();
      const misses: string[] = [];

      for (const [name, state] of Object.entries(ap3012kStates)) {
        const solution = yield* simulation.solve(ap3012kCircuit(state, models));

        expect(solution.notes, name).toEqual([]);

        for (const { signature } of boostSignatures) {
          const { nodes } = bound(bindings, signature.id);
          const item = signature.cases.find((candidate) => candidate.state === name);

          const volts = readVoltmeter(solution, {
            red: bound(nodes, signature.leads.red),
            black: bound(nodes, signature.leads.black),
          });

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
});
