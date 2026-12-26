import { Context, Effect, Layer, Random, Schedule, SubscriptionRef } from 'effect';
import type { Cause } from 'effect';
import type { HttpClient } from 'effect/http';
import { RpcClient, RpcSerialization } from 'effect/rpc';
import type { RpcClientError } from 'effect/rpc';

import { Bench, BenchRpcs, apiVersion } from '../core/api.ts';
import { Link } from '../core/desk.ts';

type Lost = RpcClientError.RpcClientError | Cause.TimeoutError;

const answerTime = '15 seconds';
const firstWait = '250 millis';
const longestWait = '4 seconds';

const waits = Schedule.min([Schedule.exponential(firstWait), Schedule.spaced(longestWait)]);

const isLost = (error: { readonly _tag: string }): error is Lost =>
  error._tag === 'RpcClientError' || error._tag === 'TimeoutError';

/**
 * The bench of the server. Each request repeats until the server answers. That is safe, because the
 * server applies each command ID and each opening ID once.
 */
export const remoteBench = (url: string): Layer.Layer<Bench | Link, never, HttpClient.HttpClient> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const client = yield* RpcClient.make(BenchRpcs);
      const isConnected = yield* SubscriptionRef.make(true);

      const report = (connected: boolean) =>
        Effect.gen(function* () {
          if ((yield* SubscriptionRef.get(isConnected)) !== connected) {
            yield* SubscriptionRef.set(isConnected, connected);
          }
        });

      const reach = <A, E extends { readonly _tag: string }>(
        request: Effect.Effect<A, E | RpcClientError.RpcClientError>,
      ): Effect.Effect<A, E> =>
        request.pipe(
          Effect.timeout(answerTime),
          Effect.tap(() => report(true)),
          Effect.tapError((error) => report(!isLost(error))),
          Effect.retry({ while: isLost, schedule: waits }),
          Effect.catchIf(isLost, Effect.die),
        );

      return Context.make(Link, { isConnected }).pipe(
        Context.add(Bench, {
          listCases: reach(client.listCases({ api: apiVersion })),
          openCase: Effect.fnUntraced(function* (caseId: string) {
            const opening = `${yield* Random.nextIntBetween(0, Number.MAX_SAFE_INTEGER)}`;

            return yield* reach(client.openCase({ api: apiVersion, caseId, opening }));
          }),
          resume: (session) => reach(client.resume({ api: apiVersion, session })),
          send: (session, command) => reach(client.send({ session, command })),
        }),
      );
    }),
  ).pipe(
    Layer.provide(RpcClient.layerProtocolHttp({ url })),
    Layer.provide(RpcSerialization.layerJson),
  );
