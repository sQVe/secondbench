import { fileURLToPath } from 'node:url';

import {
  Cause,
  Config,
  Context,
  Data,
  Effect,
  FileSystem,
  Layer,
  Path,
  Queue,
  Ref,
  Semaphore,
  Stream,
} from 'effect';
import type { Duration, Scope } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

import { groundNode } from '../../src/core/circuit.ts';
import type { Circuit } from '../../src/core/circuit.ts';
import { readBridgeFrames } from './bridgeFrame.ts';
import type { BridgeFrame } from './bridgeFrame.ts';
import { buildDeck, formatNumber, nodeName } from './deck.ts';

type EngineFailure = EngineExited | EngineTimeout | EngineProtocolError;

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
  readonly status: number;
  readonly output: readonly string[];
  readonly vector: Float64Array | undefined;
}

type Frames = Queue.Queue<BridgeFrame, EngineProtocolError | Cause.Done>;

export class EngineExited extends Data.TaggedError('EngineExited')<{
  readonly diagnostics: string;
}> {}

export class EngineTimeout extends Data.TaggedError('EngineTimeout')<{
  readonly diagnostics: string;
}> {}

export class EngineProtocolError extends Data.TaggedError('EngineProtocolError')<{
  readonly reason: string;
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

const bridgePath = fileURLToPath(new URL('../../build/ngspice-bridge', import.meta.url));
const errorPrefix = 'stderr ';
const encoder = new TextEncoder();

const circuitNodes = (circuit: Circuit): ReadonlySet<string> =>
  new Set(
    circuit.elements.flatMap((element) =>
      element._tag === 'buckOutput' ? [element.output] : [element.positive, element.negative],
    ),
  );

const circuitResistors = (circuit: Circuit): ReadonlySet<string> => {
  const resistors = circuit.elements.filter((element) => element._tag === 'resistor');

  return new Set(resistors.map((element) => element.name));
};

const isPositiveFinite = (value: number): boolean => Number.isFinite(value) && value > 0;

const diagnosticsOf = (output: readonly string[]): string =>
  output
    .filter((line) => line.startsWith(errorPrefix))
    .map((line) => line.slice(errorPrefix.length))
    .join('\n');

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

const collectFrames = (data: Stream.Stream<Uint8Array, unknown>, frames: Frames) => {
  let pending: Uint8Array = new Uint8Array();

  const receive = (chunk: Uint8Array) => {
    const read = readBridgeFrames(concatBytes(pending, chunk));

    if (read._tag === 'malformed') {
      return Queue.fail(frames, new EngineProtocolError({ reason: read.reason })).pipe(
        Effect.asVoid,
      );
    }

    pending = read.rest;

    return Queue.offerAll(frames, read.frames).pipe(Effect.asVoid);
  };

  return data.pipe(Stream.runForEach(receive), Effect.ignore, Effect.ensuring(Queue.end(frames)));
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

        case 'missing': {
          break;
        }

        case 'exit': {
          return yield* new EngineExited({ diagnostics: diagnosticsOf(output) });
        }

        case 'done': {
          return { status: frame.status, output, vector } satisfies Reply;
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
  const deckPath = path.join(directory, 'circuit.cir');

  yield* fileSystem.writeFileString(deckPath, buildDeck(circuit));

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
    }),
  );

  return { deckPath, input, handle };
});

const startSession = Effect.fn('Engine.openSession')(function* (
  circuit: Circuit,
  settings: SessionSettings,
) {
  const { deckPath, input, handle } = yield* spawnBridge(circuit, settings).pipe(Effect.orDie);
  const frames: Frames = yield* Queue.unbounded<BridgeFrame, EngineProtocolError | Cause.Done>();
  const lock = yield* Semaphore.make(1);
  const processOutput = yield* Ref.make('');

  yield* Effect.forkScoped(collectFrames(handle.stdout, frames));

  yield* Effect.forkScoped(
    handle.stderr.pipe(
      Stream.decodeText,
      Stream.runForEach((text) => Ref.update(processOutput, (current) => current + text)),
      Effect.ignore,
    ),
  );

  const exited = () =>
    Ref.get(processOutput).pipe(Effect.flatMap((text) => new EngineExited({ diagnostics: text })));

  const timedOut = () =>
    handle.kill().pipe(
      Effect.ignore,
      Effect.andThen(Ref.get(processOutput)),
      Effect.flatMap((text) => new EngineTimeout({ diagnostics: text })),
    );

  const request = (line: string) =>
    Effect.gen(function* () {
      yield* Queue.offer(input, encoder.encode(`${line}\n`));

      return yield* awaitReply(frames);
    }).pipe(
      Effect.catchIf(Cause.isDone, exited),
      Effect.timeoutOrElse({ duration: settings.timeout, orElse: timedOut }),
      Semaphore.withPermits(lock, 1),
    );

  const runCommand = (command: string) => request(`command ${command}`);

  const readVector = (name: string) => request(`vector ${name}`);

  const versionReply = yield* runCommand('version -s');
  const engineVersion = parseEngineVersion(versionReply.output);

  if (engineVersion === undefined) {
    return yield* new EngineProtocolError({ reason: 'The engine did not report its version.' });
  }

  yield* runCommand(`source ${deckPath}`);

  const nodes = circuitNodes(circuit);
  const resistors = circuitResistors(circuit);

  const readNodeVoltage = (node: string) =>
    node === groundNode
      ? Effect.succeed(0)
      : readVector(`v(${nodeName(node)})`).pipe(Effect.map((reply) => reply.vector?.[0]));

  const solveOperatingPoint: EngineSession['solveOperatingPoint'] = (requested) =>
    Effect.gen(function* () {
      const unknown = requested.find((node) => node !== groundNode && !nodes.has(node));

      if (unknown !== undefined) {
        return yield* new UnknownNode({ node: unknown });
      }

      const solve = yield* runCommand('op');
      const voltages = new Map<string, number>();

      for (const node of requested) {
        const voltage = yield* readNodeVoltage(node);

        if (voltage !== undefined) {
          voltages.set(node, voltage);
        }
      }

      yield* runCommand('destroy all');

      if (voltages.size !== requested.length) {
        return yield* new OperatingPointFailed({ diagnostics: diagnosticsOf(solve.output) });
      }

      return voltages;
    });

  const setResistance: EngineSession['setResistance'] = (name, ohms) =>
    Effect.gen(function* () {
      if (!resistors.has(name)) {
        return yield* new UnknownResistor({ name });
      }

      if (!isPositiveFinite(ohms)) {
        return yield* Effect.die(
          new RangeError(`A resistance must be positive and finite, not ${ohms}.`),
        );
      }

      yield* runCommand(`alter r_${name} = ${formatNumber(ohms)}`);

      return undefined;
    });

  return { engineVersion, solveOperatingPoint, setResistance } satisfies EngineSession;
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
      const services = yield* Effect.context<
        ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path
      >();

      const searchPath = yield* Config.String('PATH').pipe(Config.withDefault('/usr/bin:/bin'));

      const settings: SessionSettings = {
        command: options.command ?? [bridgePath],
        timeout: options.timeout ?? '10 seconds',
        searchPath,
      };

      return {
        openSession: (circuit: Circuit) =>
          startSession(circuit, settings).pipe(Effect.provide(services)),
      };
    }),
  );
