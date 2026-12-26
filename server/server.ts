import { createServer } from 'node:http';
import type { Server } from 'node:http';

import { NodeHttpServer, NodeHttpServerRequest } from '@effect/platform-node';
import { ByteSize, Effect, Layer } from 'effect';
import {
  HttpIncomingMessage,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from 'effect/http';
import type { ServeError } from 'effect/http/HttpServerError';
import { RpcSerialization, RpcServer } from 'effect/rpc';

import { ApiOutdated, Bench, BenchRpcs, apiVersion } from '../src/core/api.ts';

const statusNotFound = 404;
const readMethods = new Set(['GET', 'HEAD']);

// The platform normalizes dot segments in absolute targets. Only the literal path counts.
const healthTarget = /^(?:[a-zA-Z][\d+.a-zA-Z-]*:\/\/[^/?]*)?\/health(?:\?|$)/;

const health = HttpServerResponse.text('ok', { contentType: 'text/plain' });

const missing = HttpServerResponse.text('not found', {
  status: statusNotFound,
  contentType: 'text/plain',
});

const checkApi = (api: number): Effect.Effect<void, ApiOutdated> =>
  api === apiVersion ? Effect.void : Effect.fail(new ApiOutdated());

const benchHandlers = BenchRpcs.toLayer(
  Effect.gen(function* () {
    const bench = yield* Bench;

    return {
      openCase: ({ api, caseId }) => Effect.andThen(checkApi(api), bench.openCase(caseId)),
      resume: ({ api, session }) => Effect.andThen(checkApi(api), bench.resume(session)),
      send: ({ session, command }) => bench.send(session, command),
    };
  }),
);

// The Effect RPC client ends its address with a slash.
const rpcTarget = /^\/rpc\/?$/;
const statusTooLarge = 413;
const maximumBodyKibibytes = 16;
const maximumBody = ByteSize.kibibytes(maximumBodyKibibytes);

const tooLarge = HttpServerResponse.text('request too large', {
  status: statusTooLarge,
  contentType: 'text/plain',
});

const serveBench = RpcServer.toHttpEffect(BenchRpcs).pipe(
  Effect.provide(Layer.merge(benchHandlers, RpcSerialization.layerJson)),
);

type HttpAnswer = Effect.Success<typeof serveBench>;

const route = Effect.fnUntraced(function* (answerRpc: HttpAnswer) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const incoming = NodeHttpServerRequest.toIncomingMessage(request);

  if (request.method === 'POST' && rpcTarget.test(incoming.url ?? '')) {
    // The request keeps the body that is read here, so the RPC server finds it within the limit.
    // A handler ignores interruption, so without this a stalled body would hold up the shutdown.
    return yield* Effect.interruptible(request.text).pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, maximumBody),
      Effect.matchEffect({
        onFailure: () => Effect.succeed(tooLarge),
        onSuccess: () => answerRpc,
      }),
    );
  }

  const isHealth = readMethods.has(request.method) && healthTarget.test(incoming.url ?? '');

  return isHealth ? health : missing;
});

const drain = (listener: Server) =>
  Effect.callback<undefined>((resume) => {
    listener.close((error) => {
      const result = error === undefined ? Effect.undefined : Effect.die(error);

      resume(result);
    });
  }).pipe(
    Effect.timeoutOrElse({
      duration: '20 seconds',
      orElse: () =>
        Effect.sync(() => {
          listener.closeAllConnections();
        }),
    }),
  );

export const secondbenchServer = (
  host: string,
  port: number,
): Layer.Layer<HttpServer.HttpServer, ServeError, Bench> =>
  Layer.effect(
    HttpServer.HttpServer,
    Effect.gen(function* () {
      const listener = createServer();
      const server = yield* NodeHttpServer.make(() => listener, { host, port });
      const scope = yield* Effect.scope;

      // Leave 100 Continue and unsupported upgrades to Node's ordinary request path.
      const handler = yield* NodeHttpServer.makeHandler(route(yield* serveBench), { scope });

      yield* Effect.acquireRelease(
        Effect.sync(() => listener.on('request', handler)),
        () =>
          Effect.andThen(
            Effect.sync(() => listener.off('request', handler)),
            drain(listener),
          ),
      );

      return server;
    }),
  );
