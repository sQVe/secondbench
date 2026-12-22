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

const gap = { size: 36_000, place: 'cutout' } as const;

it('offers a gap without closing it, and closes it only for the layout sent to that address', async () => {
  const calls: unknown[] = [];

  const preview = previewServer(
    async (source, _signal, closeGap) => {
      calls.push([source.toString(), closeGap]);

      return closeGap === true ? { ...board, repaired: gap } : { gap };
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
    expect(await offered.json()).toEqual(gap);
    const closed = await send('/close-gap', 'first');
    expect(closed.status).toBe(200);
    expect(await closed.json()).toMatchObject({ repaired: gap });
    const next = await send('', 'second');
    expect(next.status).toBe(409);

    for (const path of ['?close-gap', '/close-gap?size=1', '/close-gap/', '/close-gaps']) {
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
