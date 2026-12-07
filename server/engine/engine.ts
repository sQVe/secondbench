import { fileURLToPath } from 'node:url';

import {
  Cause,
  Config,
  Context,
  Data,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Queue,
  Ref,
  Scope,
  Semaphore,
  Stream,
} from 'effect';
import type { Duration } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

import {
  circuitNodes,
  circuitResistors,
  groundNode,
  isPositiveValue,
} from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { readBridgeFrames } from './bridgeFrame.ts';
import type { BridgeFrame } from './bridgeFrame.ts';
import { buildDeck, formatNumber, nodeVoltageVector, resistorDevice } from './deck.ts';

type EngineFailure =
  | EngineExited
  | EngineTimeout
  | EngineProtocolError
  | EngineUnavailable
  | EngineCommandFailed;

export interface EngineSession {
  readonly engineVersion: string;
  readonly solveOperatingPoint: (
    nodes: readonly [string, ...(readonly string[])],
  ) => Effect.Effect<
    ReadonlyMap<string, number>,
    EngineFailure | OperatingPointFailed | UnknownNode
  >;
  readonly setResistance: (
    name: string,
    ohms: number,
  ) => Effect.Effect<void, EngineFailure | UnknownResistor>;
}

export interface EngineOptions {
  readonly command?: readonly [string, ...(readonly string[])];
  readonly timeout?: Duration.Input;
}

interface SessionSettings {
  readonly command: readonly [string, ...(readonly string[])];
  readonly timeout: Duration.Input;
  readonly searchPath: string;
}

interface Reply {
  readonly output: readonly string[];
  readonly vector: Float64Array | undefined;
}

type Frames = Queue.Queue<BridgeFrame, EngineProtocolError | Cause.Done>;

export class EngineExited extends Data.TaggedError('EngineExited')<{
  readonly diagnostics: string;
}> {}

export class EngineUnavailable extends Data.TaggedError('EngineUnavailable')<{
  readonly reason: string;
}> {}

export class EngineTimeout extends Data.TaggedError('EngineTimeout')<{
  readonly diagnostics: string;
}> {}

export class EngineProtocolError extends Data.TaggedError('EngineProtocolError')<{
  readonly reason: string;
}> {}

export class EngineCommandFailed extends Data.TaggedError('EngineCommandFailed')<{
  readonly status: number;
  readonly diagnostics: string;
}> {}

export class OperatingPointFailed extends Data.TaggedError('OperatingPointFailed')<{
  readonly diagnostics: string;
}> {}

export class UnknownNode extends Data.TaggedError('UnknownNode')<{ readonly node: string }> {}

export class UnknownResistor extends Data.TaggedError('UnknownResistor')<{
  readonly name: string;
}> {}

export class Engine extends Context.Service<
  Engine,
  {
    readonly openSession: (
      circuit: Circuit,
    ) => Effect.Effect<EngineSession, EngineFailure, Scope.Scope>;
  }
>()('secondbench/Engine') {}

const deckFile = 'circuit.cir';
const forceKillAfter = '1 second';
const bridgePath = fileURLToPath(new URL('../../build/ngspice-bridge', import.meta.url));
const errorPrefix = 'stderr ';
const processOutputLimit = 16_384;
const encoder = new TextEncoder();

const diagnosticsOf = (output: readonly string[]): string =>
  output
    .filter((line) => line.startsWith(errorPrefix))
    .map((line) => line.slice(errorPrefix.length))
    .join('\n');

const finiteOrUndefined = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isFinite(value) ? value : undefined;

const concatBytes = (first: Uint8Array, second: Uint8Array): Uint8Array => {
  const bytes = new Uint8Array(first.length + second.length);

  bytes.set(first);
  bytes.set(second, first.length);

  return bytes;
};

const parseEngineVersion = (output: readonly string[]): string | undefined => {
  const text = output.join('\n');
  const release = /\*\* (ngspice-\S+)/.exec(text)?.[1];
  const created = /Creation Date: (.+)/.exec(text)?.[1];

  return release === undefined || created === undefined ? undefined : `${release} (${created})`;
};

const collectFrames = (
  data: Stream.Stream<Uint8Array, unknown>,
  frames: Frames,
  stopBridge: Effect.Effect<void>,
) => {
  let pending: Uint8Array = new Uint8Array();

  const receive = (chunk: Uint8Array) => {
    const read = readBridgeFrames(concatBytes(pending, chunk));

    if (read._tag === 'malformed') {
      const error = new EngineProtocolError({ reason: read.reason });

      return Queue.fail(frames, error).pipe(Effect.andThen(stopBridge));
    }

    pending = read.rest;

    return Queue.offerAll(frames, read.frames).pipe(Effect.asVoid);
  };

  const truncated = new EngineProtocolError({ reason: 'The bridge ended inside a frame.' });

  const checkEnd = Effect.suspend(() =>
    pending.length === 0 ? Effect.void : Queue.fail(frames, truncated).pipe(Effect.asVoid),
  );

  return data.pipe(
    Stream.runForEach(receive),
    Effect.ignore,
    Effect.andThen(checkEnd),
    Effect.ensuring(Queue.end(frames)),
  );
};

const collectProcessOutput = (
  text: Stream.Stream<Uint8Array, unknown>,
  output: Ref.Ref<string>,
) => {
  const append = (chunk: string) =>
    Ref.update(output, (current) => (current + chunk).slice(-processOutputLimit));

  return text.pipe(Stream.decodeText, Stream.runForEach(append), Effect.ignore);
};

const awaitReply = (frames: Frames) =>
  Effect.gen(function* () {
    const output: string[] = [];
    let vector: Float64Array | undefined;

    for (;;) {
      const frame = yield* Queue.take(frames);

      switch (frame._tag) {
        case 'output': {
          output.push(frame.text);

          break;
        }

        case 'vector': {
          vector = frame.values;

          break;
        }

        case 'exit': {
          return yield* new EngineExited({ diagnostics: diagnosticsOf(output) });
        }

        case 'done': {
          if (frame.status !== 0) {
            const diagnostics = diagnosticsOf(output);

            return yield* new EngineCommandFailed({ status: frame.status, diagnostics });
          }

          return { output, vector } satisfies Reply;
        }
      }
    }
  });

const spawnBridge = Effect.fn('Engine.spawnBridge')(function* (
  circuit: Circuit,
  settings: SessionSettings,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'secondbench-engine-' });

  yield* fileSystem.writeFileString(path.join(directory, deckFile), buildDeck(circuit));

  const input = yield* Queue.unbounded<Uint8Array, Cause.Done>();
  const [executable, ...args] = settings.command;

  const handle = yield* spawner.spawn(
    ChildProcess.make(executable, args, {
      cwd: directory,
      env: { HOME: directory, PATH: settings.searchPath },
      extendEnv: false,
      stdin: Stream.fromQueue(input),
      stdout: 'pipe',
      stderr: 'pipe',
      forceKillAfter,
    }),
  );

  return { input, handle };
});

// The bridge answers one request at a time and a solve spans several requests, so each session
// operation holds the lock for all of its requests. A timeout, an interruption or a malformed
// frame ends the session, because the frames queue may still hold the reply to the request it
// abandoned. An ended session sends no more requests. The frame reader stops the bridge on a
// malformed frame, also between requests, so the stop never runs inside a request's timeout.
const connectBridge = Effect.fn('Engine.connectBridge')(function* (
  circuit: Circuit,
  settings: SessionSettings,
) {
  const { input, handle } = yield* spawnBridge(circuit, settings).pipe(
    Effect.mapError((error) => new EngineUnavailable({ reason: error.message })),
  );

  const frames: Frames = yield* Queue.unbounded<BridgeFrame, EngineProtocolError | Cause.Done>();
  const lock = yield* Semaphore.make(1);
  const processOutput = yield* Ref.make('');
  const ended = yield* Ref.make(false);

  const endSession = Ref.set(ended, true).pipe(Effect.andThen(Queue.end(input)));

  const stopBridge = endSession.pipe(
    Effect.andThen(handle.kill({ forceKillAfter })),
    Effect.ignore,
  );

  yield* Effect.forkScoped(collectFrames(handle.stdout, frames, stopBridge));
  yield* Effect.forkScoped(collectProcessOutput(handle.stderr, processOutput));

  const exited = () =>
    endSession.pipe(
      Effect.andThen(Ref.get(processOutput)),
      Effect.flatMap((text) => new EngineExited({ diagnostics: text })),
    );

  const timedOut = () =>
    stopBridge.pipe(
      Effect.andThen(Ref.get(processOutput)),
      Effect.flatMap((text) => new EngineTimeout({ diagnostics: text })),
    );

  const send = (line: string) =>
    Effect.gen(function* () {
      yield* Queue.offer(input, encoder.encode(`${line}\n`));

      return yield* awaitReply(frames);
    }).pipe(
      Effect.tapError((error) => (error._tag === 'EngineCommandFailed' ? Effect.void : endSession)),
      Effect.catchIf(Cause.isDone, exited),
      Effect.timeoutOrElse({ duration: settings.timeout, orElse: timedOut }),
    );

  const request = (line: string): Effect.Effect<Reply, EngineFailure> =>
    Effect.flatMap(Ref.get(ended), (isEnded) => (isEnded ? exited() : send(line)));

  const exclusive = <A, E>(operation: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    operation.pipe(
      Effect.onInterrupt(() => stopBridge),
      Semaphore.withPermits(lock, 1),
    );

  return { request, exclusive };
});

const startSession = Effect.fn('Engine.openSession')(function* (
  circuit: Circuit,
  settings: SessionSettings,
) {
  const { request, exclusive } = yield* connectBridge(circuit, settings);
  const runCommand = (command: string) => request(`command ${command}`);
  const readVector = (name: string) => request(`vector ${name}`);

  const startEngine = Effect.gen(function* () {
    const versionReply = yield* runCommand('version -s');
    const version = parseEngineVersion(versionReply.output);

    if (version === undefined) {
      return yield* new EngineProtocolError({ reason: 'The engine did not report its version.' });
    }

    yield* runCommand(`source ${deckFile}`);

    return version;
  });

  const engineVersion = yield* exclusive(startEngine);

  const nodes = circuitNodes(circuit);
  const resistors = circuitResistors(circuit);

  // ngspice reports success for a failed solve and then holds no vectors, so every solve reads at
  // least one node that is not ground to judge it.
  const witnessNode = [...nodes].find((node) => node !== groundNode);

  const readNodeVoltage = (node: string) =>
    node === groundNode
      ? Effect.succeed(0)
      : readVector(nodeVoltageVector(node)).pipe(
          Effect.map((reply) => finiteOrUndefined(reply.vector?.[0])),
        );

  const solveOperatingPoint: EngineSession['solveOperatingPoint'] = (requested) =>
    Effect.gen(function* () {
      const unknown = requested.find((node) => node !== groundNode && !nodes.has(node));

      if (unknown !== undefined) {
        return yield* new UnknownNode({ node: unknown });
      }

      const unique = [...new Set(requested)];
      const solve = yield* runCommand('op');
      const voltages = new Map<string, number>();

      for (const node of unique) {
        const voltage = yield* readNodeVoltage(node);

        if (voltage !== undefined) {
          voltages.set(node, voltage);
        }
      }

      const witnessVoltage =
        witnessNode === undefined || voltages.has(witnessNode)
          ? 0
          : yield* readNodeVoltage(witnessNode);

      yield* runCommand('destroy all');

      const isSolved = voltages.size === unique.length && witnessVoltage !== undefined;

      if (!isSolved) {
        return yield* new OperatingPointFailed({ diagnostics: diagnosticsOf(solve.output) });
      }

      return voltages;
    }).pipe(exclusive);

  const setResistance: EngineSession['setResistance'] = (name, ohms) =>
    Effect.gen(function* () {
      if (!resistors.has(name)) {
        return yield* new UnknownResistor({ name });
      }

      if (!isPositiveValue(ohms)) {
        return yield* Effect.die(new RangeError('A resistance must be positive and finite.'));
      }

      yield* exclusive(runCommand(`alter ${resistorDevice(name)} = ${formatNumber(ohms)}`));

      return undefined;
    });

  return { engineVersion, solveOperatingPoint, setResistance } satisfies EngineSession;
});

// Each session lives in its own scope inside the caller's, so a failed or interrupted open stops
// its bridge and removes its folder while the caller's scope stays open.
const openInSessionScope = (circuit: Circuit, settings: SessionSettings) =>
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

      const settings: SessionSettings = {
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
