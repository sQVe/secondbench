import { once } from 'node:events';
import { createServer } from 'node:http';

import { expect, it } from '@effect/vitest';

import board from '../boards/gm702b/board.json' with { type: 'json' };
import { previewServer } from './preview.ts';

const signedIn = async () => ({
  login: async () => '',
  verify: async () => undefined,
  signedIn: async () => true,
  dispose: async () => undefined,
});

const estimate = { width: 40, height: 30.5, basis: 'parts' as const };

it('offers an estimated outline, and uses it only for the layout sent to that address', async () => {
  const calls: unknown[] = [];

  const preview = previewServer(
    async (source, _signal, estimateOutline) => {
      calls.push([source.toString(), estimateOutline]);

      return estimateOutline === true
        ? { board: { ...board, outlineEstimated: 'parts' as const }, descriptions: [] }
        : { estimate };
    },
    { authenticate: signedIn },
  );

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
  const headers = { origin, 'content-type': 'application/octet-stream' };

  const send = (path: string, body: string) =>
    fetch(origin + '/api/preview' + path, { method: 'POST', headers, body });

  try {
    const offered = await send('', 'first');
    expect(offered.status).toBe(409);
    expect(await offered.json()).toEqual(estimate);
    const accepted = await send('/estimate-outline', 'first');
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({ outlineEstimated: 'parts' as const });
    const next = await send('', 'second');
    expect(next.status).toBe(409);

    for (const path of [
      '?estimate-outline',
      '/estimate-outline?size=1',
      '/estimate-outline/',
      '/estimate-outlines',
    ]) {
      const unknown = await send(path, 'third');
      expect(unknown.status).toBe(404);
    }

    expect(calls).toEqual([
      ['first', false],
      ['first', true],
      ['second', false],
    ]);
  } finally {
    listener.closeAllConnections();
    listener.close();
    await preview.dispose();
  }
});
