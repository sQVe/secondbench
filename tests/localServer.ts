import { Effect } from 'effect';
import { HttpServer } from 'effect/http';

import { secondbenchServer } from '../server/server.ts';

export const localServer = secondbenchServer('127.0.0.1', 0);

export const localServerUrl: Effect.Effect<string, never, HttpServer.HttpServer> =
  HttpServer.addressFormattedWith(Effect.succeed);
