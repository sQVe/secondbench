import { expect, it } from '@effect/vitest';
import { ConfigProvider, Effect, Fiber, Layer } from 'effect';
import { HttpClient, HttpClientResponse } from 'effect/http';
import { TestClock } from 'effect/testing';

import { PartModel, worstCost } from './model.ts';

const part = '{"footprint":"Lab:Chip"}';
const usage = { input_tokens: 2000, output_tokens: 100, cache_read_input_tokens: 10 };
const seen = { what: 'chip', fitted: true, kind: 'chip', w: 5, h: 4, opposite: false, conf: 0.9 };

const reply = (text: string, stopped = 'end_turn') =>
  Response.json({
    stop_reason: stopped,
    content: [
      { type: 'thinking', thinking: 'secret' },
      { type: 'text', text },
    ],
    usage,
  });

const says = (change: Partial<Record<keyof typeof seen, unknown>>) =>
  reply(JSON.stringify({ ...seen, ...change }));

/** Answer each request with the next reply, and keep what was sent. */
const fake = (...replies: readonly (Response | undefined)[]) => {
  const sent: { url: string; headers: object; body: unknown }[] = [];

  const client = HttpClient.make((request) => {
    const answer = replies[sent.length];
    const { body } = request;
    const text = body._tag === 'Uint8Array' ? new TextDecoder().decode(body.body) : 'null';

    sent.push({
      url: request.url,
      headers: request.headers,
      body: JSON.parse(text),
    });

    return answer ? Effect.succeed(HttpClientResponse.fromWeb(request, answer)) : Effect.never;
  });

  const settings = ConfigProvider.fromUnknown({ SECONDBENCH_AI_KEY: 'key-1' });

  const layer = PartModel.layer.pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
    Layer.provide(ConfigProvider.layer(settings)),
  );

  const ask = PartModel.pipe(
    Effect.flatMap((model) => model.ask(part)),
    Effect.provide(layer),
  );

  return { ask, sent };
};

it.effect('sends one part and nothing else about the board', () =>
  Effect.gen(function* () {
    const { ask, sent } = fake(says({}));
    const { estimate, cost } = yield* ask;

    expect(estimate).toEqual({
      fitted: true,
      kind: 'chip',
      width: 5,
      height: 4,
      opposite: false,
      confidence: 0.9,
    });

    // 2000 input tokens at $4, 10 from the cache at $0.20 and 100 output tokens at $20 a million.
    expect(cost).toBe(10_002);
    expect(cost).toBeLessThan(worstCost(part));

    expect(sent).toMatchObject([
      {
        url: 'https://api.anthropic.com/v1/messages',
        headers: { 'x-api-key': 'key-1', 'anthropic-version': '2026-10-21' },
        body: { messages: [{ role: 'user', content: part }] },
      },
    ]);
  }),
);

/** Return the estimate if the request was paid for as usual. */
const estimateOf = Effect.fn('estimateOf')(function* (response: Response) {
  const { estimate, cost } = yield* fake(response).ask;

  return cost === 10_002 ? estimate : 'wrong cost';
});

it.effect('accepts only an answer that makes sense, and still counts what it cost', () =>
  Effect.gen(function* () {
    expect(yield* estimateOf(says({ kind: 'contact' }))).toMatchObject({ kind: 'other' });
    const empty = says({ fitted: false, w: 0, h: 0 });

    expect(yield* estimateOf(empty)).toEqual({ fitted: false, confidence: 0.9 });
    expect(yield* estimateOf(says({ w: 0 }))).toBeUndefined();
    expect(yield* estimateOf(says({ h: 201 }))).toBeUndefined();
    expect(yield* estimateOf(says({ kind: 'spaceship' }))).toBeUndefined();
    expect(yield* estimateOf(says({ conf: 1.5 }))).toBeUndefined();
    expect(yield* estimateOf(reply('I cannot help with that.', 'refusal'))).toBeUndefined();
    expect(yield* estimateOf(reply(JSON.stringify(seen), 'max_tokens'))).toBeUndefined();
  }),
);

it.effect('waits as long as the service asks before it tries again', () =>
  Effect.gen(function* () {
    const busy = new Response('', { status: 429, headers: { 'retry-after': '10' } });
    const { ask, sent } = fake(busy, says({}));
    const asked = yield* Effect.forkChild(ask);

    yield* TestClock.adjust('9 seconds');
    expect(sent).toHaveLength(1);
    yield* TestClock.adjust('1 second');
    expect((yield* Fiber.join(asked)).estimate).toBeDefined();
    expect(sent).toHaveLength(2);

    const long = new Response('', { status: 429, headers: { 'retry-after': '60' } });

    expect(yield* Effect.flip(fake(long).ask)).toMatchObject({ _tag: 'ModelUnavailable' });
  }),
);

it.effect('gives up without a charge when the service refuses', () =>
  Effect.gen(function* () {
    const wrongKey = fake(new Response('', { status: 401 }));
    const refused = yield* Effect.flip(wrongKey.ask);

    expect(refused).toMatchObject({ reason: 'HTTP status 401', charged: false });
    expect(refused._tag).toBe('ModelUnavailable');
    expect(wrongKey.sent).toHaveLength(1);

    const badText = yield* Effect.flip(fake(new Response('', { status: 400 })).ask);

    expect(badText).toMatchObject({ _tag: 'PartRefused', charged: false });

    const down = fake(...Array.from({ length: 5 }, () => new Response('', { status: 529 })));
    const asked = yield* Effect.forkChild(Effect.flip(down.ask));

    yield* TestClock.adjust('7 seconds');
    expect(yield* Fiber.join(asked)).toMatchObject({ reason: 'HTTP status 529', charged: false });
    expect(down.sent).toHaveLength(4);
  }),
);

it.effect('counts a request without a readable reply as paid', () =>
  Effect.gen(function* () {
    const silent = yield* Effect.forkChild(Effect.flip(fake().ask));

    yield* TestClock.adjust('30 seconds');
    expect(yield* Fiber.join(silent)).toMatchObject({ _tag: 'PartRefused', charged: true });

    // One broken reply says nothing about the next part.
    expect(yield* Effect.flip(fake(new Response('oops')).ask)).toMatchObject({
      _tag: 'PartRefused',
      charged: true,
    });
  }),
);
