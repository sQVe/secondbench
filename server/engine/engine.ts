import { fileURLToPath } from 'node:url';

import {
  Cause,
  Config,
  Context,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Scope,
  Semaphore,
} from 'effect';
import type { Duration } from 'effect';
import { ChildProcessSpawner } from 'effect/process';

import type { Circuit } from '../../src/core/circuit.ts';
import { Simulation, SimulationUnavailable } from '../../src/core/simulation.ts';
import type { UnavailableReason } from '../../src/core/simulation.ts';
import type { BridgeSettings, EngineFailure } from './bridgeConnection.ts';
import { startSession } from './session.ts';
import type { EngineSession } from './session.ts';

export interface EngineOptions {
  readonly command?: readonly [string, ...(readonly string[])];
  readonly timeout?: Duration.Input;
}

interface OpenSession {
  readonly session: EngineSession;
  readonly scope: Scope.Closeable;
}

type PlatformServices = ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path;

const bridgePath = fileURLToPath(new URL('../../build/ngspice-bridge', import.meta.url));

const unavailableReasons = {
  EngineUnavailable: 'startFailed',
  EngineExited: 'exited',
  EngineTimeout: 'timeout',
  EngineProtocolError: 'protocol',
  EngineCommandFailed: 'commandFailed',
} as const satisfies Record<EngineFailure['_tag'], UnavailableReason>;

const toUnavailable = (failure: EngineFailure): SimulationUnavailable => {
  const diagnostics = 'reason' in failure ? failure.reason : failure.diagnostics;

  return new SimulationUnavailable({ reason: unavailableReasons[failure._tag], diagnostics });
};

// Each session lives in its own scope inside the layer's, so a failed or replaced session stops its
// bridge and removes its folder while the layer stays open.
const openSession = (layerScope: Scope.Scope, settings: BridgeSettings) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(layerScope);

    const session = yield* startSession(settings).pipe(
      Scope.provide(scope),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );

    return { session, scope } satisfies OpenSession;
  });

const keepsSession = (cause: Cause.Cause<{ readonly _tag: string }>): boolean => {
  const error = Cause.findErrorOption(cause);
  const isNoConvergence = Option.isSome(error) && error.value._tag === 'OperatingPointFailed';

  return isNoConvergence && !Cause.hasDies(cause) && !Cause.hasInterrupts(cause);
};

export const ngspiceSimulation = (
  options: EngineOptions,
): Layer.Layer<Simulation, Config.ConfigError, PlatformServices> =>
  Layer.effect(
    Simulation,
    Effect.gen(function* () {
      // The layer's own context also holds the layer's Scope, so only the three services are kept.
      const layerContext = yield* Effect.context<PlatformServices>();

      const services = Context.pick(
        ChildProcessSpawner.ChildProcessSpawner,
        FileSystem.FileSystem,
        Path.Path,
      )(layerContext);

      const layerScope = yield* Scope.Scope;
      const searchPath = yield* Config.String('PATH').pipe(Config.withDefault('/usr/bin:/bin'));
      const lock = yield* Semaphore.make(1);
      let current: OpenSession | undefined;

      const settings: BridgeSettings = {
        command: options.command ?? [bridgePath],
        timeout: options.timeout ?? '10 seconds',
        searchPath,
      };

      const dropSession = Effect.suspend(() => {
        const dropped = current;

        current = undefined;

        return dropped === undefined ? Effect.void : Scope.close(dropped.scope, Exit.void);
      });

      const liveSession = Effect.gen(function* () {
        const isEnded = current === undefined ? false : yield* current.session.isEnded;

        if (isEnded) {
          yield* dropSession;
        }

        current ??= yield* openSession(layerScope, settings);

        return current.session;
      });

      // A session is kept only after a solve that ended in a known state; any other outcome may
      // have left the bridge mid-request, so the next solve starts a new one.
      const solve = (circuit: Circuit) =>
        liveSession.pipe(
          Effect.flatMap((session) => session.solve(circuit)),
          Effect.onError((cause) => (keepsSession(cause) ? Effect.void : dropSession)),
          Effect.mapError((failure) =>
            failure._tag === 'OperatingPointFailed' ? failure : toUnavailable(failure),
          ),
          Semaphore.withPermits(lock, 1),
          Effect.provide(services),
        );

      return { solve };
    }),
  );
