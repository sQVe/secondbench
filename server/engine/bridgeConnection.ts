import { Cause, Effect, FileSystem, Path, Queue, Ref, Schema, Stream } from 'effect';
import type { Duration, Scope } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

import { readBridgeFrames } from './bridgeFrame.ts';
import type { BridgeFrame } from './bridgeFrame.ts';

export type EngineFailure =
  | EngineExited
  | EngineTimeout
  | EngineProtocolError
  | EngineUnavailable
  | EngineCommandFailed;

export interface BridgeSettings {
  readonly command: readonly [string, ...(readonly string[])];
  readonly timeout: Duration.Input;
  readonly searchPath: string;
}

export type BridgeServices =
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | Path.Path;

interface Reply {
  readonly output: readonly string[];
  readonly vectors: ReadonlyMap<string, Float64Array>;
}

interface BridgeConnection {
  readonly request: (line: string) => Effect.Effect<Reply, EngineFailure>;
  readonly stopOnInterrupt: <Value, Failure>(
    operation: Effect.Effect<Value, Failure>,
  ) => Effect.Effect<Value, Failure>;
  readonly writeDeck: (deck: string) => Effect.Effect<void, EngineUnavailable>;
  readonly isEnded: Effect.Effect<boolean>;
}

type ReplyFailure = EngineProtocolError | EngineExited | EngineCommandFailed | Cause.Done;

type Frames = Queue.Queue<BridgeFrame, EngineProtocolError | Cause.Done>;

export class EngineExited extends Schema.TaggedError<
  EngineExited,
  { readonly brand: unique symbol }
>()('EngineExited', { diagnostics: Schema.String }) {}

export class EngineUnavailable extends Schema.TaggedError<
  EngineUnavailable,
  { readonly brand: unique symbol }
>()('EngineUnavailable', { reason: Schema.String }) {}

export class EngineTimeout extends Schema.TaggedError<
  EngineTimeout,
  { readonly brand: unique symbol }
>()('EngineTimeout', { diagnostics: Schema.String }) {}

export class EngineProtocolError extends Schema.TaggedError<
  EngineProtocolError,
  { readonly brand: unique symbol }
>()('EngineProtocolError', { reason: Schema.String }) {}

export class EngineCommandFailed extends Schema.TaggedError<
  EngineCommandFailed,
  { readonly brand: unique symbol }
>()('EngineCommandFailed', { status: Schema.Finite, diagnostics: Schema.String }) {}

export const deckFile = 'circuit.cir';

export const errorPrefix = 'stderr ';

const forceKillAfter = '1 second';
const processOutputLimit = 16_384;
const encoder = new TextEncoder();

// An output frame may hold several lines, so a reply keeps one entry per line.
const outputLines = (text: string): readonly string[] =>
  text.split('\n').filter((line) => line !== '');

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

const collectFrames = (
  data: Stream.Stream<Uint8Array, unknown>,
  frames: Frames,
  stopBridge: Effect.Effect<void>,
  endSession: Effect.Effect<void>,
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

  const endFrames = Queue.end(frames).pipe(Effect.andThen(endSession));

  return data.pipe(
    Stream.runForEach(receive),
    Effect.ignore,
    Effect.andThen(checkEnd),
    Effect.ensuring(endFrames),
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

const awaitReply = Effect.fn('Engine.awaitReply')(function* (
  frames: Frames,
): Effect.fn.Return<Reply, ReplyFailure> {
  const output: string[] = [];
  const vectors = new Map<string, Float64Array>();

  for (;;) {
    const frame = yield* Queue.take(frames);

    switch (frame._tag) {
      case 'output': {
        output.push(...outputLines(frame.text));

        break;
      }

      case 'vector': {
        vectors.set(frame.name, frame.values);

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

        return { output, vectors } satisfies Reply;
      }
    }
  }
});

const spawnBridge = Effect.fn('Engine.spawnBridge')(function* (settings: BridgeSettings) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'secondbench-engine-' });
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

  const writeDeck = (deck: string) =>
    fileSystem
      .writeFileString(path.join(directory, deckFile), deck)
      .pipe(Effect.mapError((error) => new EngineUnavailable({ reason: error.message })));

  return { input, handle, writeDeck };
});

// The bridge answers one request at a time, and the simulation layer runs one solve at a time. A
// failed request, an interruption or the end of the frame stream ends the session, because the
// frames queue may still hold the reply to a request it abandoned. An ended session sends no more
// requests. The frame reader stops the bridge on a malformed frame, also between requests, so the
// stop never runs inside a request's timeout.
export const connectBridge = Effect.fn('Engine.connectBridge')(function* (
  settings: BridgeSettings,
): Effect.fn.Return<BridgeConnection, EngineUnavailable, BridgeServices | Scope.Scope> {
  const { input, handle, writeDeck } = yield* spawnBridge(settings).pipe(
    Effect.mapError((error) => new EngineUnavailable({ reason: error.message })),
  );

  const frames: Frames = yield* Queue.unbounded<BridgeFrame, EngineProtocolError | Cause.Done>();
  const processOutput = yield* Ref.make('');
  const ended = yield* Ref.make(false);

  const endSession = Ref.set(ended, true).pipe(Effect.andThen(Queue.end(input)));

  const stopBridge = endSession.pipe(
    Effect.andThen(handle.kill({ forceKillAfter })),
    Effect.ignore,
  );

  yield* Effect.forkScoped(collectFrames(handle.stdout, frames, stopBridge, endSession));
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

  const send = Effect.fn('Engine.send')(
    function* (line: string): Effect.fn.Return<Reply, ReplyFailure> {
      yield* Queue.offer(input, encoder.encode(`${line}\n`));

      return yield* awaitReply(frames);
    },
    Effect.tapError(() => endSession),
    Effect.catchIf(Cause.isDone, exited),
    Effect.timeoutOrElse({ duration: settings.timeout, orElse: timedOut }),
  );

  const request = (line: string): Effect.Effect<Reply, EngineFailure> =>
    Effect.flatMap(Ref.get(ended), (isEnded) => (isEnded ? exited() : send(line)));

  const stopOnInterrupt = <A, E>(operation: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    operation.pipe(Effect.onInterrupt(() => stopBridge));

  return { request, stopOnInterrupt, writeDeck, isEnded: Ref.get(ended) };
});
