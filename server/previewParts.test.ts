import { once } from 'node:events';
import { createServer } from 'node:http';

import { expect, it, vi } from '@effect/vitest';
import { Schema } from 'effect';

import board from '../boards/gm702b/board.json' with { type: 'json' };
import { boardSchema } from '../src/core/board.ts';
import { previewServer } from './preview.ts';
import { localEstimator } from './previewEstimates.ts';
import type { Estimator } from './previewEstimates.ts';

const signedIn = async () => ({
  login: async () => '',
  verify: async () => undefined,
  signedIn: async () => true,
  dispose: async () => undefined,
});

const first = board.parts.find((part) => part.mounted);
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(boardSchema));
const secret = { package: first?.package ?? '', part: '{"value":"only for the model"}' };

const estimate = {
  package: secret.package,
  fitted: true,
  kind: 'crystal',
  width: 3,
  height: 2,
  opposite: false,
  confidence: 0.7,
} as const;

/** Send one layout to each address and return the replies. */
const replies = async (estimator: Estimator, paths: readonly string[]) => {
  const outlines: unknown[] = [];

  const preview = previewServer(
    async (_source, _signal, estimateOutline) => {
      outlines.push(estimateOutline);

      return { board, descriptions: [secret] };
    },
    { authenticate: signedIn, estimator },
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
  const texts: string[] = [];

  try {
    for (const path of paths) {
      const reply = await fetch(origin + '/api/preview' + path, {
        method: 'POST',
        headers,
        body: 'layout',
      });

      texts.push(await reply.text());
    }
  } finally {
    listener.closeAllConnections();
    listener.close();
    await preview.dispose();
  }

  return { texts, outlines };
};

const fake = (known: Awaited<ReturnType<Estimator['look']>>) => ({
  look: async () => known,
  estimate: vi.fn<Estimator['estimate']>(async () => ({ sent: 1, estimates: [estimate] })),
});

it('asks the AI only after consent, and never sends its texts to the browser', async () => {
  const estimator = fake({ estimates: [], left: 1 });
  const { texts, outlines } = await replies(estimator, ['', '/estimate-outline']);

  expect(estimator.estimate).not.toHaveBeenCalled();

  const agreed = await replies(estimator, ['/estimate-parts', '/estimate-outline-and-parts']);

  for (const text of texts) {
    expect(decode(text)).toMatchObject({
      estimable: 1,
      parts: decode(JSON.stringify(board)).parts,
    });
  }

  for (const text of agreed.texts) {
    expect(JSON.parse(text)).toEqual({ asked: 1, sent: 1, estimates: [estimate] });
  }

  expect([...outlines, ...agreed.outlines]).toEqual([false, true, false, true]);
  expect(estimator.estimate.mock.calls.map(([sent]) => sent)).toEqual([[secret], [secret]]);
  expect([...texts, ...agreed.texts].join('')).not.toContain('only for the model');
});

it('sends the saved answers at once, and offers only the parts without one', async () => {
  const all = await replies(fake({ estimates: [estimate], left: 0 }), ['']);
  const some = await replies(fake({ estimates: [], left: 1 }), ['']);
  const [known, unknown] = [all, some].map(({ texts }): unknown => JSON.parse(texts[0] ?? ''));

  expect(known).toMatchObject({ saved: { asked: 1, sent: 0, estimates: [estimate] } });
  expect(known).not.toHaveProperty('estimable');
  expect(unknown).toMatchObject({ estimable: 1, saved: { estimates: [] } });
});

it('offers nothing while the AI is off', async () => {
  const { texts } = await replies(fake(undefined), ['']);

  expect(JSON.parse(texts[0] ?? '')).not.toHaveProperty('saved');
});

it('is off without a key', async () => {
  vi.stubEnv('SECONDBENCH_AI_KEY', '');
  const { texts } = await replies(localEstimator, ['', '/estimate-parts']);
  const [plain, asked] = texts.map((text): unknown => JSON.parse(text));

  expect(plain).not.toHaveProperty('estimable');
  expect(asked).toEqual({ asked: 1, sent: 0, estimates: [], stopped: 'unavailable' });
  vi.unstubAllEnvs();
});
