import { Cause, Duration, Effect, FileSystem, Path, Queue, Ref, Schema, Stream } from 'effect';
import type { Scope } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

import { readBridgeFrames } from './bridgeFrame.ts';
import {
  sandboxArguments,
  sandboxPasswordFile,
  sandboxPasswordText,
  sandboxProgram,
} from './sandbox.ts';

type ReplyFailure = EngineExited | EngineProtocolError | EngineCommandFailed;

export type EngineFailure = ReplyFailure | EngineTimeout | EngineUnavailable;

export type NonEmptyLines = readonly [string, ...(readonly string[])];

export interface BridgeSettings {
  readonly command: readonly [string, ...(readonly string[])];
  readonly timeout: Duration.Input;
  readonly searchPath: string;
  readonly sandbox: boolean;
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
    lines: NonEmptyLines,
  ) => Effect.Effect<readonly [Reply, ...(readonly Reply[])], EngineFailure>;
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

const takeReply = Effect.fn('Engine.takeReply')(function* (
  replies: Replies,
): Effect.fn.Return<Reply, ReplyFailure | Cause.Done> {
  const item = yield* Queue.take(replies);

  return item._tag === 'failed' ? yield* item.failure : item.reply;
});

const awaitReplies = Effect.fn('Engine.awaitReplies')(function* (
  replies: Replies,
  count: number,
): Effect.fn.Return<readonly [Reply, ...(readonly Reply[])], ReplyFailure | Cause.Done> {
  const first = yield* takeReply(replies);
  const rest: Reply[] = [];

  while (rest.length + 1 < count) {
    const remaining = count - rest.length - 1;
    const chunk = yield* Queue.takeBetween(replies, 1, remaining);

    for (const item of chunk) {
      if (item._tag === 'failed') {
        return yield* item.failure;
      }

      rest.push(item.reply);
    }
  }

  return [first, ...rest];
});

const bridgeInvocation = Effect.fn('Engine.bridgeInvocation')(function* (
  settings: BridgeSettings,
  directory: string,
) {
  const [executable, ...args] = settings.command;

  if (!settings.sandbox) {
    return { executable, args };
  }

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const passwordFile = path.join(directory, sandboxPasswordFile);

  yield* fileSystem.writeFileString(passwordFile, sandboxPasswordText);

  return {
    executable: sandboxProgram,
    args: sandboxArguments(path.resolve(executable), args, directory, passwordFile),
  };
});

const spawnBridge = Effect.fn('Engine.spawnBridge')(function* (settings: BridgeSettings) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: 'secondbench-engine-' });
  const input = yield* Queue.unbounded<Uint8Array, Cause.Done>();
  const { executable, args } = yield* bridgeInvocation(settings, directory);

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

  const commandTimeout = Duration.fromInputUnsafe(settings.timeout);

  const sendBatch: (
    lines: NonEmptyLines,
  ) => Effect.Effect<readonly [Reply, ...(readonly Reply[])], ReplyFailure | EngineTimeout> =
    Effect.fn('Engine.sendBatch')(function* (lines: NonEmptyLines) {
      const payload = encoder.encode(`${lines.join('\n')}\n`);
      const batchTimeout = Duration.times(commandTimeout, lines.length);

      return yield* Queue.offer(input, payload).pipe(
        Effect.andThen(awaitReplies(replies, lines.length)),
        Effect.tapError(() => endSession),
        Effect.catchIf(Cause.isDone, exited),
        Effect.timeoutOrElse({ duration: batchTimeout, orElse: timedOut }),
      );
    });

  const requestBatch = (
    lines: NonEmptyLines,
  ): Effect.Effect<readonly [Reply, ...(readonly Reply[])], EngineFailure> =>
    Effect.flatMap(Ref.get(ended), (isEnded) => (isEnded ? exited() : sendBatch(lines)));

  const request = (line: string): Effect.Effect<Reply, EngineFailure> =>
    requestBatch([line]).pipe(Effect.map(([first]) => first));

  const stopOnInterrupt: BridgeConnection['stopOnInterrupt'] = (operation) =>
    operation.pipe(Effect.onInterrupt(() => stopBridge));

  return { request, requestBatch, stopOnInterrupt, writeDeck, isEnded: Ref.get(ended) };
});
