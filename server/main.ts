import { NodeRuntime, NodeServices } from '@effect/platform-node';
import { Config, Effect, Layer } from 'effect';

import { benchSessions } from './bench/bench.ts';
import { ngspiceSimulation } from './engine/engine.ts';
import { secondbenchServer } from './server.ts';

const defaultPort = 4310;

const server = Layer.unwrap(
  Effect.gen(function* () {
    const host = yield* Config.String('HOST').pipe(Config.withDefault('127.0.0.1'));
    const port = yield* Config.Port('PORT').pipe(Config.withDefault(defaultPort));

    return secondbenchServer(host, port);
  }),
).pipe(
  Layer.provide(benchSessions({ simulation: ngspiceSimulation({}) })),
  Layer.provide(NodeServices.layer),
);

NodeRuntime.runMain(Layer.launch(server));
