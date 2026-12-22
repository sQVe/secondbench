import { once } from 'node:events';
import { createServer } from 'node:http';

import { expect, it } from '@effect/vitest';

import board from '../boards/gm702b/board.json' with { type: 'json' };
import { layoutLimit } from '../src/core/board.ts';
import { previewServer } from './preview.ts';

const signedIn = async () => ({
  login: async () => '',
  verify: async () => undefined,
  signedIn: async () => true,
  dispose: async () => undefined,
});

it('accepts a layout of exactly 16 MiB and names what the importer left out', async () => {
  const sizes: number[] = [];

  const preview = previewServer(
    async (source) => {
      sizes.push(source.length);

      return { ...board, omitted: ['files'] };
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

  const upload = (size: number) =>
    fetch(origin + '/api/preview', { method: 'POST', headers, body: Buffer.alloc(size, 32) });

  try {
    expect(layoutLimit).toBe(16 * 1024 * 1024);
    const accepted = await upload(layoutLimit);
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({ omitted: ['files'] });
    const refused = await upload(layoutLimit + 1);
    expect(refused.status).toBe(413);
    expect(await refused.text()).toBe('Choose one non-empty layout up to 16 MiB.');
    expect(sizes).toEqual([layoutLimit]);
  } finally {
    listener.closeAllConnections();
    listener.close();
    await preview.dispose();
  }
});
