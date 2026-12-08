import { describe, expect, it } from '@effect/vitest';
import { Schema } from 'effect';

import { readBridgeFrames } from './bridgeFrame.ts';
import type { BridgeFrame } from './bridgeFrame.ts';

const frame = (kind: number, payload: Uint8Array): Uint8Array => {
  const bytes = new Uint8Array(5 + payload.length);
  const view = new DataView(bytes.buffer);

  view.setUint32(0, payload.length, true);
  view.setUint8(4, kind);
  bytes.set(payload, 5);

  return bytes;
};

const int32 = (value: number): Uint8Array => {
  const bytes = new Uint8Array(4);

  new DataView(bytes.buffer).setInt32(0, value, true);

  return bytes;
};

const vectorPayload = (name: string, values: readonly number[]): Uint8Array => {
  const nameBytes = new TextEncoder().encode(name);
  const valuesOffset = 8 + nameBytes.length;
  const bytes = new Uint8Array(valuesOffset + values.length * 8);
  const view = new DataView(bytes.buffer);

  view.setUint32(0, nameBytes.length, true);
  bytes.set(nameBytes, 4);
  view.setUint32(4 + nameBytes.length, values.length, true);

  for (const [index, value] of values.entries()) {
    view.setFloat64(valuesOffset + index * 8, value, true);
  }

  return bytes;
};

const concat = (...parts: readonly Uint8Array[]): Uint8Array => {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;

  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }

  return bytes;
};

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
