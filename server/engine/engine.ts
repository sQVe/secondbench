import { fileURLToPath } from 'node:url';

import { Config, Context, Effect, Exit, FileSystem, Layer, Path, Scope } from 'effect';
import type { Duration } from 'effect';
import { ChildProcessSpawner } from 'effect/process';

import type { Circuit } from '../../src/core/circuit.ts';
import type { BridgeSettings, EngineFailure } from './bridgeConnection.ts';
import { startSession } from './session.ts';
import type { EngineSession } from './session.ts';

export interface EngineOptions {
  readonly command?: readonly [string, ...(readonly string[])];
  readonly timeout?: Duration.Input;
}

export class Engine extends Context.Service<
  Engine,
  {
    readonly openSession: (
      circuit: Circuit,
    ) => Effect.Effect<EngineSession, EngineFailure, Scope.Scope>;
  }
>()('secondbench/Engine') {}

const bridgePath = fileURLToPath(new URL('../../build/ngspice-bridge', import.meta.url));

// Each session lives in its own scope inside the caller's, so a failed or interrupted open stops
// its bridge and removes its folder while the caller's scope stays open.
const openInSessionScope = (circuit: Circuit, settings: BridgeSettings) =>
  Effect.gen(function* () {
    const callerScope = yield* Scope.Scope;
    const sessionScope = yield* Scope.fork(callerScope);

    return yield* startSession(circuit, settings).pipe(
      Scope.provide(sessionScope),
      Effect.onError((cause) => Scope.close(sessionScope, Exit.failCause(cause))),
    );
  });

export const ngspiceEngine = (
  options: EngineOptions,
): Layer.Layer<
  Engine,
  Config.ConfigError,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path
> =>
  Layer.effect(
    Engine,
    Effect.gen(function* () {
      // The layer's own context also holds the layer's Scope, so only the three services are kept;
      // each session then lives in the caller's scope.
      const layerContext = yield* Effect.context<
        ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path
      >();

      const services = Context.pick(
        ChildProcessSpawner.ChildProcessSpawner,
        FileSystem.FileSystem,
        Path.Path,
      )(layerContext);

      const searchPath = yield* Config.String('PATH').pipe(Config.withDefault('/usr/bin:/bin'));

      const settings: BridgeSettings = {
        command: options.command ?? [bridgePath],
        timeout: options.timeout ?? '10 seconds',
        searchPath,
      };

      return {
        openSession: (circuit: Circuit) =>
          openInSessionScope(circuit, settings).pipe(Effect.provide(services)),
      };
    }),
  );
