import { NodeServices } from '@effect/platform-node';
import { describe, expect, it } from '@effect/vitest';
import { Context, Effect, Layer } from 'effect';

import type { Circuit } from '../../src/core/circuit.ts';
import { buckSetpointVolts, buckStage } from './buckStage.ts';
import { Engine, ngspiceEngine } from './engine.ts';
import type { EngineOptions } from './engine.ts';

const fightingSources: Circuit = {
  title: 'fighting_sources',
  elements: [
    { _tag: 'voltageSource', name: 'first', positive: 'rail', negative: 'ground', volts: 1 },
    { _tag: 'voltageSource', name: 'second', positive: 'rail', negative: 'ground', volts: 2 },
    { _tag: 'resistor', name: 'load', positive: 'rail', negative: 'ground', ohms: 1 },
  ],
};

const openSession = (circuit: Circuit, options: EngineOptions = {}) => {
  const engineLayer = ngspiceEngine(options).pipe(Layer.provide(NodeServices.layer));

  return Effect.gen(function* () {
    const services = yield* Layer.build(engineLayer);
    const engine = Context.get(services, Engine);

    return yield* engine.openSession(circuit);
  });
};

describe('ngspice engine', () => {
  it.effect('solves the rail of a loaded buck stage within 1% of its setpoint', () =>
    Effect.gen(function* () {
      const session = yield* openSession(buckStage);
      const voltages = yield* session.solveOperatingPoint(['rail_sense', 'input']);
      const railVolts = voltages.get('rail_sense') ?? 0;

      expect(Math.abs(railVolts - buckSetpointVolts) / buckSetpointVolts).toBeLessThan(0.01);
      expect(voltages.get('input')).toBeCloseTo(12, 9);
    }),
  );

  it.effect('reads a shorted rail near 0 V after a resistance change in the same session', () =>
    Effect.gen(function* () {
      const session = yield* openSession(buckStage);

      yield* session.solveOperatingPoint(['rail_sense']);
      yield* session.setResistance('load', 0.05);

      const shorted = yield* session.solveOperatingPoint(['rail_sense']);

      expect(shorted.get('rail_sense')).toBeGreaterThan(0);
      expect(shorted.get('rail_sense')).toBeLessThan(0.2);
    }),
  );

  it.effect('records the ngspice build as the engine version', () =>
    Effect.gen(function* () {
      const session = yield* openSession(buckStage);

      expect(session.engineVersion).toMatch(/^ngspice-\d+/);
    }),
  );

  it.effect('fails a solve that does not converge with OperatingPointFailed', () =>
    Effect.gen(function* () {
      const session = yield* openSession(fightingSources);
      const error = yield* Effect.flip(session.solveOperatingPoint(['rail']));

      expect(error._tag).toBe('OperatingPointFailed');
    }),
  );

  it.effect(
    'refuses a resistance change on an element that is not a resistor and keeps the circuit',
    () =>
      Effect.gen(function* () {
        const session = yield* openSession(buckStage);
        const before = yield* session.solveOperatingPoint(['rail_sense']);
        const error = yield* Effect.flip(session.setResistance('decoupling', 0.05));
        const after = yield* session.solveOperatingPoint(['rail_sense']);

        expect(error).toMatchObject({ _tag: 'UnknownResistor', name: 'decoupling' });
        expect(after.get('rail_sense')).toBe(before.get('rail_sense'));
      }),
  );

  it.effect('refuses a solve for a node the circuit does not have', () =>
    Effect.gen(function* () {
      const session = yield* openSession(buckStage);
      const error = yield* Effect.flip(session.solveOperatingPoint(['rail_sense', 'missing']));

      expect(error).toMatchObject({ _tag: 'UnknownNode', node: 'missing' });
    }),
  );

  it.effect('fails with EngineExited when the engine process ends', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(openSession(buckStage, { command: ['true'] }));

      expect(error._tag).toBe('EngineExited');
    }),
  );

  it.live('fails with EngineTimeout when the engine does not answer in time', () =>
    Effect.gen(function* () {
      const options: EngineOptions = { command: ['sleep', '5'], timeout: '200 millis' };
      const error = yield* Effect.flip(openSession(buckStage, options));

      expect(error._tag).toBe('EngineTimeout');
    }),
  );
});
