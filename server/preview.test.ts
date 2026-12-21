import { once } from 'node:events';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';

import { expect, it } from '@effect/vitest';

import { previewServer } from './preview.ts';

const fixture = async (run: Parameters<typeof previewServer>[0]) => {
  const preview = previewServer(run);

  const listener = createServer((request, response) => {
    preview.middleware(request, response, () => response.end());
  });

  listener.listen(0, 'localhost');
  await once(listener, 'listening');
  const address = listener.address();

  if (address === null || typeof address === 'string') {
    throw new Error('Missing local server');
  }

  const origin = 'http://localhost:' + address.port;
  const url = origin + '/api/preview';

  const login = async () => {
    const response = await fetch(url + '/login', { method: 'POST', headers: { origin } });
    const file = await response.text();
    const mode = await stat(file);
    const link = await readFile(file, 'utf8');
    const verified = await fetch(link.trim(), { redirect: 'manual' });

    const cookie = verified.headers
      .getSetCookie()
      .map((entry) => entry.split(';')[0])
      .join('; ');

    return { cookie, mode: mode.mode, file };
  };

  return {
    origin,
    url,
    login,
    async close() {
      listener.closeAllConnections();
      listener.close();
      await preview.dispose();
    },
  };
};

it('rejects anonymous, unrelated-origin and invalid uploads before starting the importer', async () => {
  let runs = 0;

  const server = await fixture(async () => {
    runs++;

    return 'unexpected';
  });

  const { origin, url } = server;

  try {
    const request = { method: 'POST', body: 'layout', headers: { origin } };
    const anonymous = await fetch(url, request);
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get('cache-control')).toContain('no-store');
    const { cookie, mode, file } = await server.login();
    expect(mode & 0o077).toBe(0);
    await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
    const headers = { origin, cookie };

    const denied = await fetch(url, {
      ...request,
      headers: { cookie, origin: 'https://example.org' },
    });

    expect(denied.status).toBe(403);
    const invalid = await fetch(url, { ...request, headers });
    expect(invalid.status).toBe(415);
    const empty = await fetch(url, { method: 'POST', headers });
    expect(empty.status).toBe(413);
    expect(runs).toBe(0);
  } finally {
    await server.close();
  }
});

it('cancels the worker on disconnect and never serves a previous upload', async () => {
  const started = Promise.withResolvers<undefined>();
  const stopped = Promise.withResolvers<undefined>();
  const inputs: string[] = [];

  const server = await fixture((body, signal) => {
    inputs.push(body.toString());
    started.resolve(undefined);

    signal.addEventListener(
      'abort',
      () => {
        stopped.resolve(undefined);
      },
      { once: true },
    );

    return stopped.promise.then(() => 'No closed outline.');
  });

  try {
    const { cookie } = await server.login();
    const headers = { cookie, origin: server.origin, 'content-type': 'application/octet-stream' };
    const controller = new AbortController();
    const request = { method: 'POST', headers, body: 'first' };
    const pending = fetch(server.url, { ...request, signal: controller.signal });
    await started.promise;
    const busy = await fetch(server.url, request);
    expect(busy.status).toBe(429);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await stopped.promise;
    const retry = await fetch(server.url, { ...request, body: 'second' });
    expect(retry.status).toBe(422);
    expect(await retry.text()).toBe('No closed outline.');
    const missing = await fetch(server.url + '/result', request);
    expect(missing.status).toBe(404);
    expect(inputs).toEqual(['first', 'second']);
  } finally {
    await server.close();
  }
});
