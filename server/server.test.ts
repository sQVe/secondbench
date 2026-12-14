import { once } from 'node:events';
import { connect } from 'node:net';

import { it, expect } from '@effect/vitest';
import { Effect } from 'effect';

import { localServerUrl } from '../tests/localServer.ts';

const sendRawRequest = async (baseUrl: string, target: string): Promise<string> => {
  const url = new URL(baseUrl);
  const socket = connect(Number(url.port), url.hostname);
  const chunks: Buffer[] = [];
  const request = `GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`;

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
  const response = yield* Effect.promise(() => fetch(`${baseUrl}${path}`, { method }));
  const body = yield* Effect.promise(() => response.text());

  return { status: response.status, contentType: response.headers.get('content-type'), body };
});

it.effect('health answers ok', () =>
  Effect.gen(function* () {
    const response = yield* request('/health');

    expect(response).toEqual({ status: 200, contentType: 'text/plain', body: 'ok' });
  }),
);

it.effect('an unknown path answers not found', () =>
  Effect.gen(function* () {
    const response = yield* request('/missing');

    expect(response).toEqual({ status: 404, contentType: 'text/plain', body: 'not found' });
  }),
);

it.effect('health ignores the query string', () =>
  Effect.gen(function* () {
    const response = yield* request('/health?probe=1');

    expect(response).toEqual({ status: 200, contentType: 'text/plain', body: 'ok' });
  }),
);

it.effect('health answers a HEAD request', () =>
  Effect.gen(function* () {
    const response = yield* request('/health', 'HEAD');

    expect(response).toEqual({ status: 200, contentType: 'text/plain', body: '' });
  }),
);

it.effect('health refuses other methods', () =>
  Effect.gen(function* () {
    const response = yield* request('/health', 'POST');

    expect(response).toEqual({ status: 404, contentType: 'text/plain', body: 'not found' });
  }),
);

it.effect('a request target that is not a valid URL answers not found', () =>
  Effect.gen(function* () {
    const baseUrl = yield* localServerUrl;
    const reply = yield* Effect.promise(() => sendRawRequest(baseUrl, '//evil:abc/health'));

    expect(reply).toMatch(/^HTTP\/1\.1 404/);
  }),
);

it.effect('health answers an absolute-form request target', () =>
  Effect.gen(function* () {
    const baseUrl = yield* localServerUrl;
    const reply = yield* Effect.promise(() =>
      sendRawRequest(baseUrl, 'http://localhost/health?probe=1'),
    );

    expect(reply).toMatch(/^HTTP\/1\.1 200/);
  }),
);

it.effect('an absolute target with dot segments is not the health path', () =>
  Effect.gen(function* () {
    const baseUrl = yield* localServerUrl;
    const reply = yield* Effect.promise(() =>
      sendRawRequest(baseUrl, 'http://localhost/missing/../health'),
    );

    expect(reply).toMatch(/^HTTP\/1\.1 404/);
  }),
);
