import { Cause, Effect, FileSystem, Path, Queue, Ref, Schema, Stream } from 'effect';
import type { Duration, Scope } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

import { readBridgeFrames } from './bridgeFrame.ts';

type ReplyFailure = EngineExited | EngineProtocolError | EngineCommandFailed;

export type EngineFailure = ReplyFailure | EngineTimeout | EngineUnavailable;

export interface BridgeSettings {
  readonly command: readonly [string, ...(readonly string[])];
  readonly timeout: Duration.Input;
  readonly searchPath: string;
}

export type BridgeServices =
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | Path.Path;

export interface Reply {
  readonly output: readonly string[];
  readonly vectors: ReadonlyMap<string, Float64Array>;
}

interface BridgeConnection {
  readonly request: (line: string) => Effect.Effect<Reply, EngineFailure>;
  readonly requestBatch: (
    lines: readonly string[],
  ) => Effect.Effect<readonly Reply[], EngineFailure>;
  readonly stopOnInterrupt: <Value, Failure>(
    operation: Effect.Effect<Value, Failure>,
  ) => Effect.Effect<Value, Failure>;
  readonly writeDeck: (deck: string) => Effect.Effect<void, EngineUnavailable>;
  readonly isEnded: Effect.Effect<boolean>;
}

type CompletedReply =
  | { readonly _tag: 'reply'; readonly reply: Reply }
  | { readonly _tag: 'failed'; readonly failure: ReplyFailure };

type Replies = Queue.Queue<CompletedReply, EngineProtocolError | Cause.Done>;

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
const pushOutputLines = (output: string[], text: string): void => {
  if (!text.includes('\n')) {
    if (text !== '') {
      output.push(text);
    }

    return;
  }

  for (const line of text.split('\n')) {
    if (line !== '') {
      output.push(line);
    }
  }
};

const diagnosticsOf = (output: readonly string[]): string =>
  output
    .filter((line) => line.startsWith(errorPrefix))
    .map((line) => line.slice(errorPrefix.length))
    .join('\n');

const mergeBytes = (first: Uint8Array, second: Uint8Array): Uint8Array => {
  if (first.length === 0) {
    return second;
  }

  const bytes = new Uint8Array(first.length + second.length);

  bytes.set(first);
  bytes.set(second, first.length);

  return bytes;
};

const collectReplies = (
  data: Stream.Stream<Uint8Array, unknown>,
  replies: Replies,
  stopBridge: Effect.Effect<void>,
  endSession: Effect.Effect<void>,
) => {
  let pending: Uint8Array = new Uint8Array();
  let output: string[] = [];
  let vectors = new Map<string, Float64Array>();

  const receive = (chunk: Uint8Array) => {
    const read = readBridgeFrames(mergeBytes(pending, chunk));

    if (read._tag === 'malformed') {
      const error = new EngineProtocolError({ reason: read.reason });

      return Queue.fail(replies, error).pipe(Effect.andThen(stopBridge));
    }

    pending = read.rest;

    const completed: CompletedReply[] = [];

    for (const frame of read.frames) {
      switch (frame._tag) {
        case 'output': {
          pushOutputLines(output, frame.text);

          break;
        }

        case 'vector': {
          vectors.set(frame.name, frame.values);

          break;
        }

        case 'exit': {
          const failure = new EngineExited({ diagnostics: diagnosticsOf(output) });

          completed.push({ _tag: 'failed', failure });
          output = [];
          vectors = new Map();

          break;
        }

        case 'done': {
          if (frame.status === 0) {
            completed.push({ _tag: 'reply', reply: { output, vectors } });
          } else {
            const diagnostics = diagnosticsOf(output);
            const failure = new EngineCommandFailed({ status: frame.status, diagnostics });

            completed.push({ _tag: 'failed', failure });
          }

          output = [];
          vectors = new Map();

          break;
        }
      }
    }

    if (completed.length === 0) {
      return Effect.void;
    }

    return Queue.offerAll(replies, completed).pipe(Effect.asVoid);
  };

  const truncated = new EngineProtocolError({ reason: 'The bridge ended inside a frame.' });

  const checkEnd = Effect.suspend(() =>
    pending.length === 0 ? Effect.void : Queue.fail(replies, truncated).pipe(Effect.asVoid),
  );

  const endReplies = Queue.end(replies).pipe(Effect.andThen(endSession));

  return data.pipe(
    Stream.runForEach(receive),
    Effect.ignore,
    Effect.andThen(checkEnd),
    Effect.ensuring(endReplies),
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

const awaitReplies = Effect.fn('Engine.awaitReplies')(function* (
  replies: Replies,
  count: number,
): Effect.fn.Return<readonly Reply[], ReplyFailure | Cause.Done> {
  const collected: Reply[] = [];

  while (collected.length < count) {
    const remaining = count - collected.length;
    const chunk = yield* Queue.takeBetween(replies, 1, remaining);

    for (const item of chunk) {
      if (item._tag === 'failed') {
        return yield* item.failure;
      }

      collected.push(item.reply);
    }
  }

  return collected;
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

// The bridge answers requests in order, and the simulation layer runs one solve at a time. A
// failed request, an interruption or the end of the frame stream ends the session, because the
// replies queue may still hold the reply to a request it abandoned. An ended session sends no more
// requests. The frame reader stops the bridge on a malformed frame, also between requests, so the
// stop never runs inside a request's timeout.
export const connectBridge = Effect.fn('Engine.connectBridge')(function* (
  settings: BridgeSettings,
): Effect.fn.Return<BridgeConnection, EngineUnavailable, BridgeServices | Scope.Scope> {
  const { input, handle, writeDeck } = yield* spawnBridge(settings).pipe(
    Effect.mapError((error) => new EngineUnavailable({ reason: error.message })),
  );

  const replies: Replies = yield* Queue.unbounded<
    CompletedReply,
    EngineProtocolError | Cause.Done
  >();

  const processOutput = yield* Ref.make('');
  const ended = yield* Ref.make(false);

  const endSession = Ref.set(ended, true).pipe(Effect.andThen(Queue.end(input)));

  const stopBridge = endSession.pipe(
    Effect.andThen(handle.kill({ forceKillAfter })),
    Effect.ignore,
  );

  yield* Effect.forkScoped(collectReplies(handle.stdout, replies, stopBridge, endSession));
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

  const sendBatch: (
    lines: readonly string[],
  ) => Effect.Effect<readonly Reply[], ReplyFailure | EngineTimeout> = Effect.fn(
    'Engine.sendBatch',
  )(
    function* (lines: readonly string[]) {
      if (lines.length === 0) {
        return [];
      }

      const payload = encoder.encode(`${lines.join('\n')}\n`);

      yield* Queue.offer(input, payload);

      return yield* awaitReplies(replies, lines.length);
    },
    Effect.tapError(() => endSession),
    Effect.catchIf(Cause.isDone, exited),
    Effect.timeoutOrElse({ duration: settings.timeout, orElse: timedOut }),
  );

  const requestBatch = (lines: readonly string[]): Effect.Effect<readonly Reply[], EngineFailure> =>
    Effect.flatMap(Ref.get(ended), (isEnded) => (isEnded ? exited() : sendBatch(lines)));

  const request = (line: string): Effect.Effect<Reply, EngineFailure> =>
    requestBatch([line]).pipe(
      Effect.flatMap((batch) => {
        const first = batch[0];

        return first === undefined
          ? Effect.die(new Error('Expected one reply for a single bridge request.'))
          : Effect.succeed(first);
      }),
    );

  const stopOnInterrupt: BridgeConnection['stopOnInterrupt'] = (operation) =>
    operation.pipe(Effect.onInterrupt(() => stopBridge));

  return { request, requestBatch, stopOnInterrupt, writeDeck, isEnded: Ref.get(ended) };
});
