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

const routes = HttpServer.serve(
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const incoming = NodeHttpServerRequest.toIncomingMessage(request);

    const isHealth = readMethods.has(request.method) && healthTarget.test(incoming.url ?? '');

    return isHealth ? health : missing;
  }),
);

// Effect defers 100 Continue until a body read. These routes never read the body.
const createListener = () =>
  createServer().on('checkContinue', (_request, response) => {
    response.writeContinue();
  });

export const secondbenchServer = (
  host: string,
  port: number,
): Layer.Layer<HttpServer.HttpServer, ServeError> =>
  routes.pipe(Layer.provideMerge(NodeHttpServer.layerServer(createListener, { host, port })));
