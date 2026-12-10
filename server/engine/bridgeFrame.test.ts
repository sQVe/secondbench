import { describe, expect, it } from '@effect/vitest';
import { Schema } from 'effect';

import {
  concatBridgeBytes,
  encodeBridgeFrame,
  encodeInt32Payload,
  encodeVectorPayload,
} from '../../tests/bridgeFrameEncoding.ts';
import { readBridgeFrames } from './bridgeFrame.ts';
import type { BridgeFrame } from './bridgeFrame.ts';

const frame = encodeBridgeFrame;
const int32 = encodeInt32Payload;
const vectorPayload = encodeVectorPayload;
const concat = concatBridgeBytes;

const plain = (frames: readonly BridgeFrame[]) =>
  frames.map((item) => (item._tag === 'vector' ? { ...item, values: [...item.values] } : item));

const output = frame(1, new TextEncoder().encode('stderr Warning: gmin stepping failed'));
const vector = frame(2, vectorPayload('n_rail', [0.5, -1.25, 3.3]));
const done = frame(4, int32(-1));
const exit = frame(5, int32(1));

const shortVectorPayload = vectorPayload('n_rail', [1, 2]).subarray(0, -4);

const emptyRailPayload = vectorPayload('n_rail', []);

const cutLengthPayload = emptyRailPayload.subarray(0, 2);

const cutNamePayload = emptyRailPayload.subarray(0, 6);

const cutCountPayload = emptyRailPayload.subarray(0, 12);

describe('readBridgeFrames', () => {
  it('decodes each kind of frame in order', () => {
    const read = readBridgeFrames(concat(output, vector, done, exit));

    expect(read._tag === 'read' && plain(read.frames)).toEqual([
      { _tag: 'output', text: 'stderr Warning: gmin stepping failed' },
      { _tag: 'vector', name: 'n_rail', values: [0.5, -1.25, 3.3] },
      { _tag: 'done', status: -1 },
      { _tag: 'exit', status: 1 },
    ]);

    expect(read._tag === 'read' && read.rest.length > 0).toBe(false);
  });

  it('keeps a frame whose payload has not all arrived as rest', () => {
    const partial = concat(done, vector.subarray(0, -1));
    const read = readBridgeFrames(partial);

    expect(read._tag === 'read' && plain(read.frames)).toEqual([{ _tag: 'done', status: -1 }]);
    expect(read._tag === 'read' && read.rest).toEqual(vector.subarray(0, -1));
  });

  it('decodes an empty vector', () => {
    const read = readBridgeFrames(frame(2, vectorPayload('n_rail', [])));

    expect(read._tag === 'read' && plain(read.frames)).toEqual([
      { _tag: 'vector', name: 'n_rail', values: [] },
    ]);
  });

  it('decodes a vector with a non-ASCII UTF-8 name', () => {
    const read = readBridgeFrames(frame(2, vectorPayload('n_café', [3.3])));

    expect(read._tag === 'read' && plain(read.frames)).toEqual([
      { _tag: 'vector', name: 'n_café', values: [3.3] },
    ]);
  });

  it.each([
    ['an unknown kind', frame(3, new Uint8Array()), 'unknown kind 3'],
    [
      'a vector whose count disagrees with its length',
      frame(2, shortVectorPayload),
      'does not match its count',
    ],
    [
      'a vector too short for its name length',
      frame(2, cutLengthPayload),
      'too few bytes for its name length',
    ],
    [
      'a vector whose name runs past its payload',
      frame(2, cutNamePayload),
      'name runs past its payload',
    ],
    ['a vector with no room for its count', frame(2, cutCountPayload), 'no room for its count'],
    ['a done frame without a status', frame(4, new Uint8Array(2)), 'holds 2 bytes, not 4'],
  ])('rejects %s', (_, bytes, reason) => {
    const read = readBridgeFrames(bytes);

    expect(read._tag === 'malformed' && read.reason).toContain(reason);
  });

  const stream = concat(output, vector, done, done);
  const whole = readBridgeFrames(stream);

  it.prop(
    'decodes the same frames from any split of the bytes as from the whole buffer',
    {
      cuts: Schema.Array(
        Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: stream.length }))),
      ),
    },
    ({ cuts }) => {
      const sortedCuts = cuts.toSorted((left, right) => left - right);
      const bounds = [0, ...sortedCuts, stream.length];
      const frames: BridgeFrame[] = [];
      let pending: Uint8Array = new Uint8Array();

      for (const [index, start] of bounds.slice(0, -1).entries()) {
        const chunk = stream.subarray(start, bounds[index + 1]);
        const read = readBridgeFrames(concat(pending, chunk));

        expect(read._tag).toBe('read');

        if (read._tag === 'read') {
          frames.push(...read.frames);
          pending = read.rest;
        }
      }

      const expected = whole._tag === 'read' ? plain(whole.frames) : [];

      expect(plain(frames)).toEqual(expected);
      expect(pending.length > 0).toBe(false);
    },
  );
});
