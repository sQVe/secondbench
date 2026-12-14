import { createServer } from 'node:http';

import { NodeHttpServer, NodeHttpServerRequest } from '@effect/platform-node';
import { Effect, Layer } from 'effect';
import { HttpServer, HttpServerRequest, HttpServerResponse } from 'effect/http';
import type { ServeError } from 'effect/http/HttpServerError';

const statusNotFound = 404;
const readMethods = new Set(['GET', 'HEAD']);

// The platform normalizes dot segments in absolute targets. Only the literal path counts.
const healthTarget = /^(?:[a-zA-Z][\d+.a-zA-Z-]*:\/\/[^/?]*)?\/health(?:\?|$)/;

const health = HttpServerResponse.text('ok', { contentType: 'text/plain' });

const missing = HttpServerResponse.text('not found', {
  status: statusNotFound,
  contentType: 'text/plain',
});

const route = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const incoming = NodeHttpServerRequest.toIncomingMessage(request);

  const isHealth = readMethods.has(request.method) && healthTarget.test(incoming.url ?? '');

  return isHealth ? health : missing;
});

export const secondbenchServer = (
  host: string,
  port: number,
): Layer.Layer<HttpServer.HttpServer, ServeError> =>
  Layer.effect(
    HttpServer.HttpServer,
    Effect.gen(function* () {
      const listener = createServer();
      const server = yield* NodeHttpServer.make(() => listener, { host, port });
      const scope = yield* Effect.scope;

      // Leave 100 Continue and unsupported upgrades to Node's ordinary request path.
      const handler = yield* NodeHttpServer.makeHandler(route, { scope });

      yield* Effect.acquireRelease(
        Effect.sync(() => listener.on('request', handler)),
        () => Effect.sync(() => listener.off('request', handler)),
      );

      return server;
    }),
  );
