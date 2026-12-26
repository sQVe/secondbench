import { NodeServices } from '@effect/platform-node';
import { Effect, Layer } from 'effect';
import { HttpServer } from 'effect/http';

import { benchSessions } from '../server/bench/bench.ts';
import { secondbenchServer } from '../server/server.ts';
import { localSimulation } from './simulation.ts';

export const localBench = benchSessions({ simulation: localSimulation }).pipe(
  Layer.provide(NodeServices.layer),
);

export const localServer = secondbenchServer('127.0.0.1', 0).pipe(Layer.provide(localBench));

export const localServerUrl: Effect.Effect<string, never, HttpServer.HttpServer> =
  HttpServer.addressFormattedWith(Effect.succeed);
