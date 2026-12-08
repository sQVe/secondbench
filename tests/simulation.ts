import { NodeServices } from '@effect/platform-node';
import { Context, Effect, Layer } from 'effect';
import type { Config, Scope } from 'effect';

import { ngspiceSimulation } from '../server/engine/engine.ts';
import type { EngineOptions } from '../server/engine/engine.ts';
import type { Circuit } from '../src/core/circuit.ts';
import { Simulation } from '../src/core/simulation.ts';
import type { SimulationFailure, Solution } from '../src/core/simulation.ts';

// The ngspice simulation in the test's scope, so each test gets its own bridge.
export const buildSimulation = (
  options: EngineOptions = {},
): Effect.Effect<Simulation['Service'], Config.ConfigError, Scope.Scope> => {
  const simulationLayer = ngspiceSimulation(options).pipe(Layer.provide(NodeServices.layer));

  return Layer.build(simulationLayer).pipe(
    Effect.map((services) => Context.get(services, Simulation)),
  );
};

export const solveOnce = (
  circuit: Circuit,
  options: EngineOptions = {},
): Effect.Effect<Solution, SimulationFailure | Config.ConfigError, Scope.Scope> =>
  buildSimulation(options).pipe(Effect.flatMap((simulation) => simulation.solve(circuit)));
