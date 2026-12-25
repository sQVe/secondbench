import { once } from 'node:events';
import { readFile, stat, unlink } from 'node:fs/promises';
import { createServer, request as send } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

import { expect, it } from '@effect/vitest';

import { previewServer } from './preview.ts';
import { localAuth } from './previewAuth.ts';
import { MissingKicadError } from './previewWorker.ts';

const fixture = async (
  run: Parameters<typeof previewServer>[0],
  options: Parameters<typeof previewServer>[1] = {},
) => {
  const preview = previewServer(run, options);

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
    listener,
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

it('says that KiCad is missing and hides any other fault', async () => {
  const faults = [new MissingKicadError(), new Error('secret path')];

  const server = await fixture(async () => {
    throw faults.shift() ?? new Error('Unexpected import');
  });

  try {
    const { cookie } = await server.login();
    const headers = { cookie, origin: server.origin, 'content-type': 'application/octet-stream' };
    const request = { method: 'POST', headers, body: 'layout' };
    const missing = await fetch(server.url, request);
    expect(missing.status).toBe(503);
    expect(await missing.text()).toContain('KiCad 10 is missing.');
    const other = await fetch(server.url, request);
    expect(other.status).toBe(503);
    expect(await other.text()).toBe('Private preview is unavailable.');
  } finally {
    await server.close();
  }
});

it('sends a used sign-in link to a page that says so', async () => {
  const server = await fixture(undefined);

  try {
    const request = { method: 'POST', headers: { origin: server.origin } };
    const file = await (await fetch(server.url + '/login', request)).text();
    const link = (await readFile(file, 'utf8')).trim();
    const first = await fetch(link, { redirect: 'manual' });
    const second = await fetch(link, { redirect: 'manual' });
    expect(first.headers.get('location')).toBe('/?preview');
    expect(second.headers.get('location')).toBe('/?preview=stale-link');
    expect(second.headers.getSetCookie()).toEqual([]);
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

/** Serve an import that ends only when told to, and return once its visitor has left. */
const abandoned = async () => {
  const started = Promise.withResolvers<undefined>();
  const left = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  const inputs: string[] = [];

  const server = await fixture(async (body, signal) => {
    inputs.push(body.toString());

    if (body.toString() === 'alpha') {
      signal.addEventListener('abort', () => {
        left.resolve(undefined);
      });

      started.resolve(undefined);
      await release.promise;
    }

    return 'Result for ' + body.toString();
  });

  const { cookie } = await server.login();
  const headers = { cookie, origin: server.origin, 'content-type': 'application/octet-stream' };

  const upload = (body: string, signal?: AbortSignal) =>
    fetch(server.url, { method: 'POST', headers, body, ...(signal ? { signal } : {}) });

  const stop = new AbortController();
  const pending = upload('alpha', stop.signal);

  await started.promise;
  stop.abort();
  await expect(pending).rejects.toThrow('aborted');
  await left.promise;

  return { server, inputs, upload, release };
};

it('starts the next import once the one that the user stopped has ended', async () => {
  const { server, inputs, upload, release } = await abandoned();

  try {
    const next = upload('beta');

    await delay(50);
    expect(inputs).toEqual(['alpha']);
    release.resolve(undefined);
    expect(await (await next).text()).toBe('Result for beta');
  } finally {
    await server.close();
  }
});

it('starts no import for a visitor who left while waiting for a stopped one', async () => {
  const { server, inputs, upload, release } = await abandoned();

  try {
    const leave = new AbortController();
    const waiting = upload('beta', leave.signal);

    await delay(50);
    leave.abort();
    await expect(waiting).rejects.toThrow('aborted');
    await delay(50);
    release.resolve(undefined);
    expect(await (await upload('gamma')).text()).toBe('Result for gamma');
    expect(inputs).toEqual(['alpha', 'gamma']);
  } finally {
    await server.close();
  }
});

it('answers each of two tenants with only their own layout', async () => {
  const release = Promise.withResolvers<undefined>();
  const started = Promise.withResolvers<undefined>();

  const server = await fixture(async (body) => {
    started.resolve(undefined);
    await release.promise;

    return 'Result for ' + body.toString();
  });

  try {
    const tenants = [await server.login(), await server.login()];
    const [first = '', second = ''] = tenants.map(({ cookie }) => cookie);
    expect(first).not.toBe(second);

    const upload = (cookie: string, body: string) => {
      const type = 'application/octet-stream';
      const headers = { cookie, origin: server.origin, 'content-type': type };

      return fetch(server.url, { method: 'POST', headers, body });
    };

    const pending = upload(first, 'alpha');
    await started.promise;
    const refused = await upload(second, 'beta');
    expect(refused.status).toBe(429);
    expect(await refused.text()).not.toContain('alpha');
    release.resolve(undefined);
    expect(await (await pending).text()).toBe('Result for alpha');
    const later = await upload(second, 'beta');
    expect(later.headers.get('cache-control')).toContain('no-store');
    expect(await later.text()).toBe('Result for beta');
  } finally {
    await server.close();
  }
});

it('retries sign-in initialization and recreates a missing local link', async () => {
  let attempts = 0;

  const server = await fixture(undefined, {
    authenticate: async (origin: string) => {
      attempts++;

      if (attempts === 1) {
        throw new Error('Temporary startup failure');
      }

      return localAuth(origin);
    },
  });

  const request = { method: 'POST', headers: { origin: server.origin } };

  try {
    const first = await fetch(server.url + '/session', request);
    expect(first.status).toBe(503);
    const second = await fetch(server.url + '/login', request);
    expect(second.status).toBe(200);
    const path = await second.text();
    await unlink(path);
    const { cookie } = await server.login();
    expect(cookie.length).toBeGreaterThan(0);
    expect(attempts).toBe(2);
  } finally {
    await server.close();
  }
});

it('allows a complete upload during a partial read and returns 408 to the slow sender', async () => {
  const calls: string[] = [];

  const server = await fixture(
    async (source) => {
      calls.push(source.toString());

      return 'No closed outline.';
    },
    { uploadTimeout: 500 },
  );

  try {
    const { cookie } = await server.login();
    const headers = { origin: server.origin, cookie, 'content-type': 'application/octet-stream' };
    const received = once(server.listener, 'request');

    const slow = send(server.url, {
      method: 'POST',
      headers: { ...headers, 'content-length': '7' },
    });

    const result = once(slow, 'response');
    slow.write('first');
    await received;
    const ready = await fetch(server.url, { method: 'POST', headers, body: 'second' });
    expect(ready.status).toBe(422);
    await expect(result).resolves.toMatchObject([{ statusCode: 408 }]);
    expect(calls).toEqual(['second']);
  } finally {
    await server.close();
  }
});

it('reads at most two uploads at once', async () => {
  const server = await fixture(async () => 'No closed outline.', { uploadTimeout: 500 });

  try {
    const { cookie } = await server.login();
    const headers = { origin: server.origin, cookie, 'content-type': 'application/octet-stream' };

    const slow = [1, 2].map(async () => {
      const received = once(server.listener, 'request');

      const upload = send(server.url, {
        method: 'POST',
        headers: { ...headers, 'content-length': '7' },
      });

      const answer = once(upload, 'response');
      upload.write('first');
      await received;

      return answer;
    });

    await delay(100);
    const third = await fetch(server.url, { method: 'POST', headers, body: 'third' });
    expect(third.status).toBe(429);
    const answers = await Promise.all(slow);
    expect(answers).toMatchObject([[{ statusCode: 408 }], [{ statusCode: 408 }]]);
  } finally {
    await server.close();
  }
});
