import { once } from 'node:events';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';

import { afterEach, expect, test } from 'vitest';

import { createSecondbenchServer } from './server.ts';

const server = createSecondbenchServer();

const baseUrl = async (): Promise<string> => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const { port } = server.address() as AddressInfo;

  return `http://127.0.0.1:${port}`;
};

const sendRawRequest = async (target: string): Promise<string> => {
  const url = new URL(await baseUrl());
  const socket = connect(Number(url.port), url.hostname);
  const chunks: Buffer[] = [];
  const request = `GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`;

  socket.on('data', (chunk: Buffer) => chunks.push(chunk));
  socket.write(request);
  await once(socket, 'end');

  return Buffer.concat(chunks).toString();
};

afterEach(() => {
  server.close();
});

test('health answers ok', async () => {
  const response = await fetch(`${await baseUrl()}/health`);

  expect(response.status).toBe(200);
  expect(await response.text()).toBe('ok');
});

test('an unknown path answers not found', async () => {
  const response = await fetch(`${await baseUrl()}/missing`);

  expect(response.status).toBe(404);
});

test('health ignores the query string', async () => {
  const response = await fetch(`${await baseUrl()}/health?probe=1`);

  expect(response.status).toBe(200);
});

test('health answers a HEAD request', async () => {
  const response = await fetch(`${await baseUrl()}/health`, { method: 'HEAD' });

  expect(response.status).toBe(200);
});

test('health refuses other methods', async () => {
  const response = await fetch(`${await baseUrl()}/health`, { method: 'POST' });

  expect(response.status).toBe(404);
});

test('a request target that is not a valid URL answers not found', async () => {
  const reply = await sendRawRequest('//evil:abc/health');

  expect(reply).toMatch(/^HTTP\/1\.1 404/);
});

test('health answers an absolute-form request target', async () => {
  const reply = await sendRawRequest('http://localhost/health?probe=1');

  expect(reply).toMatch(/^HTTP\/1\.1 200/);
});
