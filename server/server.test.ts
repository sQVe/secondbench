import { once } from 'node:events';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import type { Socket } from 'node:net';

import { NodeHttpServer } from '@effect/platform-node';
import { it, expect } from '@effect/vitest';
import { Context, Deferred, Effect, Exit, Fiber, Layer, Scope } from 'effect';
import { TestClock } from 'effect/testing';

import { localBench, localServer, localServerUrl } from '../tests/localServer.ts';
import { secondbenchServer } from './server.ts';

const openConnection = (baseUrl: string) => {
  const url = new URL(baseUrl);

  return connect(Number(url.port), url.hostname);
};

const connectClient = Context.Reference('secondbench/test/connectClient', {
  defaultValue: () => openConnection,
});

const acquireClient = (baseUrl: string) =>
  Effect.acquireRelease(
    Effect.map(connectClient, (open) => open(baseUrl)),
    (client) =>
      Effect.sync(() => {
        client.destroy();
      }),
  );

const withClient = Effect.fn('withClient')(function* (
  exchange: (socket: Socket) => Promise<string>,
) {
  const baseUrl = yield* localServerUrl;
  const socket = yield* acquireClient(baseUrl);

  return yield* Effect.tryPromise(() => exchange(socket));
}, Effect.scoped);

const sendRawRequest = (target: string, headers = '', body = '') =>
  withClient(async (socket) => {
    const chunks: Buffer[] = [];
    const request = `GET ${target} HTTP/1.1\r\nHost: localhost\r\n${headers}Connection: close\r\n\r\n${body}`;

    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    socket.write(request);
    await once(socket, 'end');

    return Buffer.concat(chunks).toString();
  });

const sendBodyAndNextRequest = withClient(async (socket) => {
  const headers = 'Expect: 100-continue\r\nContent-Length: 1';
  const nextRequest = 'GET /missing HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n';
  let reply = '';
  let sent = false;

  socket.on('data', (chunk: Buffer) => {
    reply += chunk.toString();

    if (!sent && reply.includes('100 Continue\r\n\r\n')) {
      sent = true;
      socket.write(`x${nextRequest}`);
    }
  });

  socket.write(`GET /health HTTP/1.1\r\nHost: localhost\r\n${headers}\r\n\r\n`);
  await once(socket, 'end');

  return reply;
});

const openScopedConnection = Effect.fn('openScopedConnection')(function* () {
  const parent = yield* Effect.scope;
  const scope = yield* Scope.fork(parent);
  const services = yield* Layer.buildWithScope(localServer, scope);
  const baseUrl = yield* Effect.provide(localServerUrl, services);

  const socket = yield* acquireClient(baseUrl);
  const waitForClose = Effect.tryPromise(() => once(socket, 'close'));
  const closed = yield* Effect.forkChild(waitForClose, { startImmediately: true });

  return { scope, socket, closed };
});

const startShutdown = (scope: Scope.Closeable) =>
  Effect.forkChild(Scope.close(scope, Exit.void), { startImmediately: true });

const request = Effect.fn('request')(function* (
  path: string,
  method: 'GET' | 'HEAD' | 'POST' = 'GET',
) {
  const baseUrl = yield* localServerUrl;
  const response = yield* Effect.tryPromise(() => fetch(`${baseUrl}${path}`, { method }));
  const body = yield* Effect.tryPromise(() => response.text());

  return { status: response.status, contentType: response.headers.get('content-type'), body };
});

it.effect('health answers ok', () =>
  Effect.gen(function* () {
    const response = yield* request('/health');

    expect(response).toEqual({ status: 200, contentType: 'text/plain', body: 'ok' });
  }).pipe(Effect.provide(localServer)),
);

it.effect('an unknown path answers not found', () =>
  Effect.gen(function* () {
    const response = yield* request('/missing');

    expect(response).toEqual({ status: 404, contentType: 'text/plain', body: 'not found' });
  }).pipe(Effect.provide(localServer)),
);

it.effect('health ignores the query string', () =>
  Effect.gen(function* () {
    const response = yield* request('/health?probe=1');

    expect(response).toEqual({ status: 200, contentType: 'text/plain', body: 'ok' });
  }).pipe(Effect.provide(localServer)),
);

it.effect('health answers a HEAD request', () =>
  Effect.gen(function* () {
    const response = yield* request('/health', 'HEAD');

    expect(response).toEqual({ status: 200, contentType: 'text/plain', body: '' });
  }).pipe(Effect.provide(localServer)),
);

it.effect('health refuses other methods', () =>
  Effect.gen(function* () {
    const response = yield* request('/health', 'POST');

    expect(response).toEqual({ status: 404, contentType: 'text/plain', body: 'not found' });
  }).pipe(Effect.provide(localServer)),
);

it.effect('a request target that is not a valid URL answers not found', () =>
  Effect.gen(function* () {
    const reply = yield* sendRawRequest('//evil:abc/health');

    expect(reply).toMatch(/^HTTP\/1\.1 404/);
  }).pipe(Effect.provide(localServer)),
);

it.effect('health answers an absolute-form request target', () =>
  Effect.gen(function* () {
    const reply = yield* sendRawRequest('http://localhost/health?probe=1');

    expect(reply).toMatch(/^HTTP\/1\.1 200/);
  }).pipe(Effect.provide(localServer)),
);

it.effect('an absolute target with dot segments is not the health path', () =>
  Effect.gen(function* () {
    const reply = yield* sendRawRequest('http://localhost/missing/../health');

    expect(reply).toMatch(/^HTTP\/1\.1 404/);
  }).pipe(Effect.provide(localServer)),
);

it.effect('health acknowledges a request body before the final response', () =>
  Effect.gen(function* () {
    const headers = 'Expect: 100-continue\r\nContent-Length: 1\r\n';

    const reply = yield* sendRawRequest('/health', headers);

    expect(reply).toMatch(/^HTTP\/1\.1 100 Continue\r\n\r\nHTTP\/1\.1 200/);
    expect(reply).toMatch(/ok$/);
  }).pipe(Effect.provide(localServer)),
);

it.effect('health rejects a longer path with the same prefix', () =>
  Effect.gen(function* () {
    const response = yield* request('/healthz');

    expect(response).toEqual({ status: 404, contentType: 'text/plain', body: 'not found' });
  }).pipe(Effect.provide(localServer)),
);

it.effect('health accepts an uppercase absolute scheme', () =>
  Effect.gen(function* () {
    const reply = yield* sendRawRequest('HTTP://localhost/health');

    expect(reply).toMatch(/^HTTP\/1\.1 200/);
  }).pipe(Effect.provide(localServer)),
);

it.effect('each listener serves health in a shared layer memo map', () =>
  Effect.gen(function* () {
    const memoMap = yield* Layer.makeMemoMap;
    const scope = yield* Effect.scope;
    const another = secondbenchServer('127.0.0.1', 0).pipe(Layer.provide(localBench));
    const first = yield* Layer.buildWithMemoMap(localServer, memoMap, scope);
    const second = yield* Layer.buildWithMemoMap(another, memoMap, scope);

    const firstUrl = yield* Effect.provide(localServerUrl, first);
    const secondUrl = yield* Effect.provide(localServerUrl, second);
    const firstResponse = yield* Effect.provide(request('/health'), first);
    const secondResponse = yield* Effect.provide(request('/health'), second);

    expect(firstUrl).not.toBe(secondUrl);
    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);
  }),
);

it.effect('health handles a chunked request with an unsupported upgrade', () =>
  Effect.gen(function* () {
    const headers = 'Connection: Upgrade\r\nUpgrade: example\r\nTransfer-Encoding: chunked\r\n';

    const reply = yield* sendRawRequest('/health', headers, '0\r\n\r\n');

    expect(reply).toMatch(/^HTTP\/1\.1 200/);
    expect(reply).toMatch(/ok$/);
  }).pipe(Effect.provide(localServer)),
);

it.effect('health keeps the connection usable after 100 Continue', () =>
  Effect.gen(function* () {
    const reply = yield* sendBodyAndNextRequest;

    expect(reply).toMatch(/^HTTP\/1\.1 100 Continue\r\n\r\nHTTP\/1\.1 200/);
    expect(reply).toContain('okHTTP/1.1 404');
    expect(reply).toMatch(/not found$/);
  }).pipe(Effect.provide(localServer)),
);

it.effect('a request completed after shutdown gets a final unavailable response', () =>
  Effect.gen(function* () {
    const { scope, socket, closed } = yield* openScopedConnection();
    const chunks: Buffer[] = [];

    socket.on('data', (chunk: Buffer) => chunks.push(chunk));

    // Hold the last body byte so the connection stays active when shutdown starts.
    socket.write('GET /health HTTP/1.1\r\nHost: localhost\r\nContent-Length: 1\r\n\r\n');
    yield* Effect.tryPromise(() => once(socket, 'data'));

    const closing = yield* startShutdown(scope);

    socket.end(
      'xGET /health HTTP/1.1\r\nHost: localhost\r\nExpect: 100-continue\r\nConnection: close\r\n\r\n',
    );

    yield* Fiber.join(closed);
    yield* Fiber.join(closing);

    const reply = Buffer.concat(chunks).toString();

    expect(reply).toMatch(/^HTTP\/1\.1 200/);
    expect(reply).toMatch(/okHTTP\/1\.1 100 Continue\r\n\r\nHTTP\/1\.1 503/);
  }),
);

it.effect('shutdown does not wait for a stalled command', () =>
  Effect.gen(function* () {
    const { scope, socket, closed } = yield* openScopedConnection();

    socket.on('data', () => undefined);

    socket.write(
      'POST /rpc HTTP/1.1\r\nHost: localhost\r\nExpect: 100-continue\r\nContent-Length: 9\r\n\r\n',
    );

    yield* Effect.tryPromise(() => once(socket, 'data'));

    const closing = yield* startShutdown(scope);

    yield* TestClock.adjust('20 seconds');
    yield* Fiber.join(closed);
    yield* Fiber.join(closing);
  }),
);

it.effect('shutdown stops waiting for incomplete headers at 20 seconds', () =>
  Effect.gen(function* () {
    const { scope, socket, closed } = yield* openScopedConnection();

    socket.write('GET /health HTTP/1.1\r\nHost: localhost\r\n\r\nGET /health HTTP/1.1\r\n');
    yield* Effect.tryPromise(() => once(socket, 'data'));

    const closing = yield* startShutdown(scope);

    yield* TestClock.adjust('19 seconds');
    const before = closing.pollUnsafe();

    yield* TestClock.adjust('1 second');
    const after = closing.pollUnsafe();

    const peerCloseTimeoutMilliseconds = 1000;

    socket.setTimeout(peerCloseTimeoutMilliseconds, () => {
      socket.destroy();
    });

    yield* Fiber.join(closed);
    yield* Fiber.join(closing);

    expect(before).toBeUndefined();
    expect(after).toBeDefined();
    expect(socket.readableEnded).toBe(true);
  }),
);

it.effect('interrupting a waiting test destroys the client before server cleanup', () =>
  Effect.gen(function* () {
    const responseStarted = yield* Deferred.make<undefined>();
    let clientDestroyed = false;

    const pendingRequest = Effect.gen(function* () {
      const { scope, socket, closed } = yield* openScopedConnection();

      yield* Scope.addFinalizer(
        scope,
        Effect.sync(() => {
          clientDestroyed = socket.destroyed;
          // Let the server drain even if the client finalizer is missing.
          socket.destroy();
        }),
      );

      socket.write('GET /health HTTP/1.1\r\nHost: localhost\r\nContent-Length: 1\r\n\r\n');
      yield* Effect.tryPromise(() => once(socket, 'data'));
      yield* Deferred.succeed(responseStarted, undefined);
      yield* Fiber.join(closed);
    });

    const waiting = yield* Effect.forkChild(Effect.scoped(pendingRequest));

    yield* Effect.raceFirst(Deferred.await(responseStarted), Fiber.join(waiting));
    yield* Fiber.interrupt(waiting);

    const exit = yield* Fiber.await(waiting);

    expect(Exit.hasInterrupts(exit)).toBe(true);
    expect(clientDestroyed).toBe(true);
  }),
);

for (const [name, pending] of [
  ['a raw request', sendRawRequest('/health')],
  ['a request waiting for 100 Continue', sendBodyAndNextRequest],
] as const) {
  it.effect(`interrupting ${name} closes the client before any reply`, () => {
    const received = Promise.withResolvers<undefined>();
    let client: Socket | undefined;

    const withholdReply = () => {
      received.resolve(undefined);
    };

    const listener = createServer(withholdReply);

    listener.on('checkContinue', withholdReply);

    const server = NodeHttpServer.layerServer(() => listener, { host: '127.0.0.1', port: 0 });

    return Effect.gen(function* () {
      const observed = Effect.updateService(pending, connectClient, (open) => (baseUrl) => {
        client = open(baseUrl);

        return client;
      });

      const waiting = yield* Effect.forkChild(observed);

      yield* Effect.raceFirst(
        Effect.promise(() => received.promise),
        Effect.andThen(Fiber.join(waiting), Effect.die('Unexpected reply')),
      );

      yield* Fiber.interrupt(waiting);
      const exit = yield* Fiber.await(waiting);

      expect(Exit.hasInterrupts(exit)).toBe(true);
      expect(client?.destroyed, 'Interruption must destroy the client socket').toBe(true);
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          listener.closeAllConnections();
        }),
      ),
      Effect.provide(server),
    );
  });
}
