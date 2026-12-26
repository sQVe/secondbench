import { Context, Effect, Layer, Queue, Random, Stream, SubscriptionRef } from 'effect';

import { Bench, BenchUnavailable } from './api.ts';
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

        const settle = ({ id }: Command, problem: BenchState['problem'], answer?: PlayerBench) =>
          SubscriptionRef.update(state, (current) => ({
            ...current,
            confirmed:
              answer === undefined ? current.confirmed : newerBench(current.confirmed, answer),
            pending: current.pending.filter((command) => command.id !== id),
            problem,
          }));

        const close = SubscriptionRef.update(state, (current) => ({
          ...current,
          pending: [],
          isClosed: true,
        }));

        const deliver = Effect.fnUntraced(function* (command: Command) {
          yield* server.send(session, command).pipe(
            Effect.catchDefect((defect) =>
              Effect.andThen(
                Effect.logError('The bench gave no valid answer', defect),
                Effect.fail(new BenchUnavailable()),
              ),
            ),
            Effect.matchEffect({
              onSuccess: (answer) => settle(command, null, answer),
              onFailure: (error) => {
                switch (error._tag) {
                  case 'CommandRefused':
                    return settle(command, error.reason);

                  case 'BenchUnavailable':
                    return settle(command, 'unavailable');

                  case 'SessionMissing':
                    return close;

                  default:
                    return error satisfies never;
                }
              },
            }),
          );
        });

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
          }));

          yield* Queue.offer(outbox, command);
        });

        return { states: SubscriptionRef.changes(state), act };
      }),
    );
}
