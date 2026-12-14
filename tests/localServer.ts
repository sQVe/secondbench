import { NodeHttpServer } from '@effect/platform-node';
import { Context, Effect, Layer } from 'effect';
import { HttpServer } from 'effect/http';

import { secondbenchServer } from '../server/server.ts';

const localServer = secondbenchServer.pipe(Layer.provideMerge(NodeHttpServer.layerTest));

export const localServerUrl = Effect.gen(function* () {
  const services = yield* Layer.build(localServer);
  const server = Context.get(services, HttpServer.HttpServer);

  return HttpServer.formatAddress(server.address);
});
