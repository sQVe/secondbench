import { Context, Effect, Layer, Queue, Random, Stream, SubscriptionRef } from 'effect';
import type { Cause } from 'effect';

import { Bench } from './api.ts';
import type { Action, Command, OpenedBench, PlayerBench } from './api.ts';
import { newerBench } from './bench.ts';
import type { BenchState } from './bench.ts';

const idRadix = 36;

/** Whether the last request reached the server. */
export class Link extends Context.Service<
  Link,
  { readonly isConnected: SubscriptionRef.SubscriptionRef<boolean> }
>()('secondbench/core/desk/Link') {}

/** One open bench. It sends the commands of the page one by one and keeps the state for every view. */
export class Desk extends Context.Service<
  Desk,
  {
    readonly states: Stream.Stream<BenchState>;
    /** Show the action at once and send it. The answer arrives in `states`. */
    readonly act: (action: Action) => Effect.Effect<void>;
  }
>()('secondbench/core/desk/Desk') {
  /** For a page that shows a board without a repair. */
  static readonly none: Layer.Layer<Desk> = Layer.succeed(Desk, {
    states: Stream.never,
    act: () => Effect.void,
  });

  static readonly layer = ({
    session,
    bench,
  }: OpenedBench): Layer.Layer<Desk, never, Bench | Link> =>
    Layer.effect(
      Desk,
      Effect.gen(function* () {
        const server = yield* Bench;
        const link = yield* Link;
        const outbox = yield* Queue.unbounded<Command>();
        // The server remembers command IDs through a reload, so each page load needs its own.
        const page = yield* Random.nextIntBetween(0, Number.MAX_SAFE_INTEGER);
        let count = 0;

        const state = yield* SubscriptionRef.make<BenchState>({
          confirmed: bench,
          pending: [],
          isConnected: true,
          isClosed: false,
          problem: null,
        });

        const settle = (
          { id, action }: Command,
          { problem, bench: answer }: Pick<BenchState, 'problem'> & { bench?: PlayerBench },
        ) =>
          SubscriptionRef.update(state, (current) => ({
            ...current,
            confirmed: newerBench(current.confirmed, answer ?? current.confirmed),
            pending: current.pending.filter((command) => command.id !== id),
            // The result of a check matters more than a lead that failed just before it.
            problem: action._tag === 'finish' ? problem : (problem ?? current.problem),
          }));

        const close = SubscriptionRef.update(state, (current) => ({
          ...current,
          pending: [],
          isClosed: true,
        }));

        // Nobody knows whether the command was applied, so ask how the bench stands now.
        const recover = Effect.fnUntraced(function* (command: Command, cause: Cause.Cause<never>) {
          yield* Effect.logError('The bench gave no valid answer', cause);

          yield* server.resume(session).pipe(
            Effect.flatMap((now) => settle(command, { problem: 'unavailable', bench: now })),
            Effect.catchCause(() => close),
          );
        });

        const deliver = (command: Command) =>
          server.send(session, command).pipe(
            Effect.flatMap((answer) => settle(command, { problem: null, bench: answer })),
            Effect.catchTags({
              CommandRefused: ({ reason }) => settle(command, { problem: reason }),
              BenchUnavailable: () => settle(command, { problem: 'unavailable' }),
              SessionMissing: () => close,
            }),
            Effect.catchCause((cause) => recover(command, cause)),
          );

        yield* Stream.runForEach(SubscriptionRef.changes(link.isConnected), (isConnected) =>
          SubscriptionRef.update(state, (current) => ({ ...current, isConnected })),
        ).pipe(Effect.forkScoped);

        yield* Queue.take(outbox).pipe(Effect.flatMap(deliver), Effect.forever, Effect.forkScoped);

        const act = Effect.fn('Desk.act')(function* (action: Action) {
          const { isClosed } = yield* SubscriptionRef.get(state);

          if (isClosed) {
            return;
          }

          count += 1;
          const command = { id: `${page.toString(idRadix)}-${count}`, action };

          yield* SubscriptionRef.update(state, (current) => ({
            ...current,
            pending: [...current.pending, command],
            problem: null,
          }));

          yield* Queue.offer(outbox, command);
        });

        return { states: SubscriptionRef.changes(state), act };
      }),
    );
}
