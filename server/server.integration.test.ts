import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { RpcClient, RpcSerialization } from 'effect/rpc';

import board from '../boards/ap3012k/board.json' with { type: 'json' };
import { BenchRpcs, apiVersion } from '../src/core/api.ts';
import type { Action } from '../src/core/api.ts';
import { localServer, localServerUrl } from '../tests/localServer.ts';

const caseId = 'ap3012k/no-5v';
const rail = 'a68b0386';
const ground = '7c44c96d';
const coil = '616adcc2';

const answers = Effect.fnUntraced(function* () {
  const url = `${yield* localServerUrl}/rpc`;
  const bodies: string[] = [];

  const recording: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);

    bodies.push(await response.clone().text());

    return response;
  };

  const protocol = RpcClient.layerProtocolHttp({ url }).pipe(
    Layer.provide([FetchHttpClient.layer, RpcSerialization.layerJson]),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, recording)),
  );

  const client = yield* RpcClient.make(BenchRpcs).pipe(
    Effect.provide(yield* Layer.build(protocol)),
  );

  return { url, bodies, client };
});

it.effect('a repair over HTTP never tells the browser which part is faulty', () =>
  Effect.gen(function* () {
    const { bodies, client } = yield* answers();
    const { session } = yield* client.openCase({ api: apiVersion, caseId, opening: 'one' });
    const pads = board.parts.flatMap((part) => part.pads.map((pad) => pad.id));
    const padOf = (start: string) => pads.find((id) => id.startsWith(start)) ?? start;

    const actions: readonly Action[] = [
      { _tag: 'switchPower', on: true },
      { _tag: 'placeLead', lead: 'black', pad: padOf(ground) },
      { _tag: 'placeLead', lead: 'red', pad: padOf(rail) },
      { _tag: 'finish' },
      { _tag: 'switchPower', on: false },
      { _tag: 'setMeter', mode: 'ohms' },
      { _tag: 'placeLead', lead: 'red', pad: padOf(coil) },
      { _tag: 'placeLead', lead: 'red', pad: padOf(rail) },
      { _tag: 'finish' },
      { _tag: 'setMeter', mode: 'volts' },
      { _tag: 'removePart', part: 'C1' },
      { _tag: 'fitPart', part: 'C1' },
      { _tag: 'switchPower', on: true },
      { _tag: 'finish' },
    ];

    for (const [index, action] of actions.entries()) {
      yield* client.send({ session, command: { id: `${index}`, action } });
    }

    const last = yield* client.resume({ api: apiVersion, session });
    const volts = last.reading?._tag === 'volts' ? last.reading.volts : null;

    expect(last).toMatchObject({ sequence: actions.length, fittedParts: ['C1'] });
    expect(volts).toBeCloseTo(2.83, 1);
    expect(bodies).toHaveLength(actions.length + 2);
    expect(bodies.join('\n')).not.toMatch(/L1|openParts|goal"/);
  }).pipe(Effect.scoped, Effect.provide(localServer)),
);

it.effect('the list of repairs names each complaint and nothing else', () =>
  Effect.gen(function* () {
    const { bodies, client } = yield* answers();
    const listed = yield* client.listCases({ api: apiVersion });

    expect(listed.find((entry) => entry.caseId === caseId)).toEqual({
      caseId,
      title: 'No 5 V',
      complaint: 'The board gets 3.3 V, but nothing on its 5 V side works.',
    });

    expect(bodies.join('\n')).not.toMatch(/openParts|goal"|"(?:L1|D2|R1|R2)"/);
  }).pipe(Effect.scoped, Effect.provide(localServer)),
);

it.effect('an older page is told to reload', () =>
  Effect.gen(function* () {
    const { client } = yield* answers();
    const api = apiVersion - 1;

    expect(yield* Effect.flip(client.openCase({ api, caseId, opening: 'one' }))).toMatchObject({
      _tag: 'ApiOutdated',
    });

    expect(yield* Effect.flip(client.resume({ api, session: 'any' }))).toMatchObject({
      _tag: 'ApiOutdated',
    });
  }).pipe(Effect.scoped, Effect.provide(localServer)),
);

it.effect('a request that is too large is refused', () =>
  Effect.gen(function* () {
    const { url } = yield* answers();
    const body = 'x'.repeat(17 * 1024);
    const response = yield* Effect.tryPromise(() => fetch(url, { method: 'POST', body }));

    expect(response.status).toBe(413);
  }).pipe(Effect.scoped, Effect.provide(localServer)),
);
