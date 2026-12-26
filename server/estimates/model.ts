import { createHash } from 'node:crypto';

import { Config, Context, Duration, Effect, Layer, Option, Redacted, Schema } from 'effect';
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http';

import { partKinds } from '../../src/core/correction.ts';
import type { PartEstimate } from '../../src/core/correction.ts';
import { instructions } from './instructions.ts';

export interface ModelAnswer {
  /** Nothing if the answer makes no sense. */
  readonly estimate: PartEstimate | undefined;
  /** In millionths of a dollar. */
  readonly cost: number;
}

const address = 'https://api.anthropic.com/v1/messages';

export const model = 'claude-opus-5-6';

/** The answer is short, but the model thinks first and that counts too. */
export const outputTokens = 4000;
export const effort = 'high';

// Millionths of a dollar for one token. Writing to the cache is the dearest way to send one.
const price = { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 };

const smallest = 0.1;
const largest = 200;

export const answerSchema = {
  type: 'object',
  properties: {
    what: { type: 'string' },
    fitted: { type: 'boolean' },
    kind: { type: 'string', enum: [...partKinds, 'contact'] },
    w: { type: 'number' },
    h: { type: 'number' },
    opposite: { type: 'boolean' },
    conf: { type: 'number' },
  },
  required: ['what', 'fitted', 'kind', 'w', 'h', 'opposite', 'conf'],
  additionalProperties: false,
};

const question = createHash('sha256').update(JSON.stringify([instructions, answerSchema, effort]));
const shortened = 12;

/** Names what gave an answer: the model and a short hash of what it was asked. */
export const modelVersion = `${model} ${question.digest('hex').slice(0, shortened)}`;

const answer = Schema.Struct({
  fitted: Schema.Boolean,
  kind: Schema.Literals([...partKinds, 'contact']),
  w: Schema.Finite,
  h: Schema.Finite,
  opposite: Schema.Boolean,
  conf: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
});

const answerText = Schema.fromJsonString(answer);

const count = Schema.optionalKey(Schema.NullOr(Schema.Finite));

const message = Schema.Struct({
  stop_reason: Schema.NullOr(Schema.String),
  content: Schema.Array(
    Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
  ),
  usage: Schema.Struct({
    input_tokens: Schema.Finite,
    output_tokens: Schema.Finite,
    cache_creation_input_tokens: count,
    cache_read_input_tokens: count,
  }),
});

type Message = typeof message.Type;

/** This part got no answer, but another may. `charged` tells whether the request may have cost money anyway. */
export class PartRefused extends Schema.TaggedError<
  PartRefused,
  { readonly brand: unique symbol }
>()('PartRefused', {
  reason: Schema.String,
  charged: Schema.Boolean,
}) {}

/** No part gets an answer now. `charged` tells whether the request may have cost money anyway. */
export class ModelUnavailable extends Schema.TaggedError<
  ModelUnavailable,
  { readonly brand: unique symbol }
>()('ModelUnavailable', {
  reason: Schema.String,
  charged: Schema.Boolean,
}) {}

class Busy extends Schema.TaggedError<Busy, { readonly brand: unique symbol }>()('Busy', {
  code: Schema.Finite,
  wait: Schema.optionalKey(Schema.Finite),
}) {}

/** Return the most that one question can cost, in millionths of a dollar. A token has at least one byte. */
export const worstCost = (part: string): number => {
  const sent = [instructions, JSON.stringify(answerSchema), JSON.stringify(part)].join('');
  const wrapping = 1000;

  return (Buffer.byteLength(sent) + wrapping) * price.cacheWrite + outputTokens * price.output;
};

const costOf = ({ usage }: Message) =>
  Math.ceil(
    usage.input_tokens * price.input +
      (usage.cache_creation_input_tokens ?? 0) * price.cacheWrite +
      (usage.cache_read_input_tokens ?? 0) * price.cacheRead +
      usage.output_tokens * price.output,
  );

/** Return what an answer says, or nothing if it makes no sense. */
export const readEstimate = (said: unknown): PartEstimate | undefined => {
  const decoded = Schema.decodeUnknownOption(answer)(said);
  const found = Option.getOrUndefined(decoded);

  if (!found) {
    return undefined;
  }

  const { fitted, kind, w: width, h: height, opposite, conf: confidence } = found;

  if (!fitted) {
    return { fitted, confidence };
  }

  if (Math.min(width, height) < smallest || Math.max(width, height) > largest) {
    return undefined;
  }

  return {
    fitted,
    kind: kind === 'contact' ? 'other' : kind,
    width,
    height,
    opposite,
    confidence,
  };
};

const readAnswer = ({ stop_reason: stopped, content }: Message): PartEstimate | undefined => {
  const text = content.find((block) => block.type === 'text')?.text ?? '';
  const said = Schema.decodeOption(answerText)(text);

  return stopped === 'end_turn' ? readEstimate(Option.getOrUndefined(said)) : undefined;
};

const status = {
  ok: 200,
  invalid: 400,
  timeout: 408,
  conflict: 409,
  large: 413,
  busy: 429,
  server: 500,
};

const unsure = new Set([status.timeout, status.conflict]);

/** These HTTP statuses say nothing about the next part. */
export const ofThisPart: ReadonlySet<number> = new Set([status.invalid, status.large, ...unsure]);

const retries = 3;
/** In seconds. */
const longestWait = 20;

const refuse = (response: HttpClientResponse.HttpClientResponse) => {
  const { status: code, headers } = response;
  const wait = Number(headers['retry-after']);

  if (code === status.busy || code >= status.server) {
    return Effect.fail(new Busy({ code, ...(wait > 0 ? { wait } : {}) }));
  }

  const reason = 'HTTP status ' + code;

  return ofThisPart.has(code)
    ? Effect.fail(new PartRefused({ reason, charged: unsure.has(code) }))
    : Effect.fail(new ModelUnavailable({ reason, charged: false }));
};

/** The hosted model that names a part. It sees one part at a time, so a text in one cannot change another. */
export class PartModel extends Context.Service<
  PartModel,
  { readonly ask: (part: string) => Effect.Effect<ModelAnswer, PartRefused | ModelUnavailable> }
>()('secondbench/server/estimates/PartModel') {
  static readonly layer: Layer.Layer<PartModel, Config.ConfigError, HttpClient.HttpClient> =
    Layer.effect(
      PartModel,
      Effect.gen(function* () {
        const key = yield* Config.Redacted('SECONDBENCH_AI_KEY');
        const client = yield* HttpClient.HttpClient;

        const send = Effect.fn('PartModel.send')(
          function* (part: string) {
            const response = yield* HttpClientRequest.post(address).pipe(
              HttpClientRequest.setHeader('x-api-key', Redacted.value(key)),
              HttpClientRequest.setHeader('anthropic-version', '2026-10-21'),
              HttpClientRequest.bodyJsonUnsafe({
                model,
                max_tokens: outputTokens,
                system: instructions,
                output_config: {
                  effort,
                  format: { type: 'json_schema', schema: answerSchema },
                },
                messages: [{ role: 'user', content: part }],
              }),
              client.execute,
            );

            return response.status === status.ok
              ? yield* HttpClientResponse.schemaBodyJson(message)(response)
              : yield* refuse(response);
          },
          (effect) => Effect.timeout(effect, '30 seconds'),
          Effect.catchTags({
            // A broken reply says nothing about the next part, but a lost connection does.
            HttpClientError: ({ response }) => {
              const broken = response
                ? new PartRefused({ reason: 'Broken reply', charged: true })
                : new ModelUnavailable({ reason: 'No connection', charged: true });

              return Effect.fail(broken);
            },
            SchemaError: () =>
              Effect.fail(new PartRefused({ reason: 'Unknown reply', charged: true })),
            TimeoutError: () =>
              Effect.fail(new PartRefused({ reason: 'No reply in time', charged: true })),
          }),
        );

        const ask = Effect.fn('PartModel.ask')(function* (
          part: string,
        ): Effect.fn.Return<ModelAnswer, PartRefused | ModelUnavailable> {
          for (let attempt = 0; ; attempt++) {
            const pause = 2 ** attempt;

            const reply = yield* send(part).pipe(
              Effect.catchTag('Busy', ({ code, wait = 0 }) =>
                attempt === retries || wait > longestWait
                  ? Effect.fail(
                      new ModelUnavailable({ reason: 'HTTP status ' + code, charged: false }),
                    )
                  : Effect.sleep(Duration.seconds(Math.max(wait, pause))),
              ),
            );

            if (reply) {
              return { estimate: readAnswer(reply), cost: costOf(reply) };
            }
          }
        });

        return { ask };
      }),
    );
}
