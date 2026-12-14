import { once } from 'node:events';
import { connect } from 'node:net';

import { it, expect } from '@effect/vitest';
import { Effect } from 'effect';
import { HttpServer } from 'effect/http';

import { secondbenchServer } from './server.ts';

const localServer = secondbenchServer('127.0.0.1', 0);
const localServerUrl = HttpServer.addressFormattedWith(Effect.succeed);

const sendRawRequest = async (baseUrl: string, target: string, headers = ''): Promise<string> => {
  const url = new URL(baseUrl);
  const socket = connect(Number(url.port), url.hostname);
  const chunks: Buffer[] = [];
  const request = `GET ${target} HTTP/1.1\r\nHost: localhost\r\n${headers}Connection: close\r\n\r\n`;

  socket.on('data', (chunk: Buffer) => chunks.push(chunk));
  socket.write(request);
  await once(socket, 'end');

  return Buffer.concat(chunks).toString();
};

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
    const baseUrl = yield* localServerUrl;
    const reply = yield* Effect.tryPromise(() => sendRawRequest(baseUrl, '//evil:abc/health'));

    expect(reply).toMatch(/^HTTP\/1\.1 404/);
  }).pipe(Effect.provide(localServer)),
);

it.effect('health answers an absolute-form request target', () =>
  Effect.gen(function* () {
    const baseUrl = yield* localServerUrl;

    const reply = yield* Effect.tryPromise(() =>
      sendRawRequest(baseUrl, 'http://localhost/health?probe=1'),
    );

    expect(reply).toMatch(/^HTTP\/1\.1 200/);
  }).pipe(Effect.provide(localServer)),
);

it.effect('an absolute target with dot segments is not the health path', () =>
  Effect.gen(function* () {
    const baseUrl = yield* localServerUrl;

    const reply = yield* Effect.tryPromise(() =>
      sendRawRequest(baseUrl, 'http://localhost/missing/../health'),
    );

    expect(reply).toMatch(/^HTTP\/1\.1 404/);
  }).pipe(Effect.provide(localServer)),
);

it.effect('health acknowledges a request body before the final response', () =>
  Effect.gen(function* () {
    const baseUrl = yield* localServerUrl;
    const headers = 'Expect: 100-continue\r\nContent-Length: 1\r\n';

    const reply = yield* Effect.tryPromise(() => sendRawRequest(baseUrl, '/health', headers));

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
    const baseUrl = yield* localServerUrl;

    const reply = yield* Effect.tryPromise(() =>
      sendRawRequest(baseUrl, 'HTTP://localhost/health'),
    );

    expect(reply).toMatch(/^HTTP\/1\.1 200/);
  }).pipe(Effect.provide(localServer)),
);
