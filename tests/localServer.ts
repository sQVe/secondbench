import { Context, Effect, Layer } from 'effect';
import { HttpServer } from 'effect/http';

import { secondbenchServer } from '../server/server.ts';

const localServer = secondbenchServer('127.0.0.1', 0);

export const localServerUrl = Effect.gen(function* () {
  const services = yield* Layer.build(localServer);
  const server = Context.get(services, HttpServer.HttpServer);

  return HttpServer.formatAddress(server.address);
});
