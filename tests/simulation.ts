import { NodeServices } from '@effect/platform-node';
import { Context, Effect, Layer } from 'effect';
import type { Config, Scope } from 'effect';

import type { BridgeServices } from '../server/engine/bridgeConnection.ts';
import { ngspiceSimulation } from '../server/engine/engine.ts';
import type { EngineOptions } from '../server/engine/engine.ts';
import type { Circuit } from '../src/core/circuit.ts';
import { Simulation } from '../src/core/simulation.ts';
import type { SimulationFailure, Solution } from '../src/core/simulation.ts';

export const localSimulation = ngspiceSimulation({}).pipe(Layer.provide(NodeServices.layer));

// The ngspice simulation in the test's scope, so each test gets its own bridge.
export const buildSimulation = (
  options: EngineOptions = {},
): Effect.Effect<Simulation['Service'], Config.ConfigError, BridgeServices | Scope.Scope> =>
  Layer.build(ngspiceSimulation(options)).pipe(
    Effect.map((services) => Context.get(services, Simulation)),
  );

export const solveOnce = (
  circuit: Circuit,
  options: EngineOptions = {},
): Effect.Effect<Solution, SimulationFailure | Config.ConfigError, BridgeServices | Scope.Scope> =>
  buildSimulation(options).pipe(Effect.flatMap((simulation) => simulation.solve(circuit)));
