import { NodeHttpServerRequest } from '@effect/platform-node';
import { Effect } from 'effect';
import { HttpServer, HttpServerRequest, HttpServerResponse } from 'effect/http';

const statusNotFound = 404;
const readMethods = new Set(['GET', 'HEAD']);

// The platform normalizes dot segments in absolute targets. Only the literal path counts.
const healthTarget = /^(?:[a-zA-Z][\d+.a-zA-Z-]*:\/\/[^/?]*)?\/health(?:\?|$)/;

const health = HttpServerResponse.text('ok', { contentType: 'text/plain' });
const missing = HttpServerResponse.text('not found', {
  status: statusNotFound,
  contentType: 'text/plain',
});

export const secondbenchServer = HttpServer.serve(
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const incoming = NodeHttpServerRequest.toIncomingMessage(request);

    const isHealth = readMethods.has(request.method) && healthTarget.test(incoming.url ?? '');

    return isHealth ? health : missing;
  }),
);
