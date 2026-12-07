export type BridgeFrame =
  | { readonly _tag: 'output'; readonly text: string }
  | { readonly _tag: 'vector'; readonly values: Float64Array }
  | { readonly _tag: 'missing' }
  | { readonly _tag: 'done'; readonly status: number }
  | { readonly _tag: 'exit'; readonly status: number };

export type BridgeFrameRead =
  | {
      readonly _tag: 'read';
      readonly frames: readonly BridgeFrame[];
      readonly rest: Uint8Array;
    }
  | { readonly _tag: 'malformed'; readonly reason: string };

// These values match enum frame_kind in ngspiceBridge.c.
const frameKind = { output: 1, vector: 2, missing: 3, done: 4, exit: 5 } as const;
const kindOffset = 4;
const headerLength = 5;
const statusLength = 4;
const countLength = 4;
const valueLength = 8;
const decoder = new TextDecoder();

const readStatus = (payload: DataView): number | string =>
  payload.byteLength === statusLength
    ? payload.getInt32(0, true)
    : `A status frame holds ${payload.byteLength} bytes, not ${statusLength}.`;

const readVector = (payload: DataView): Float64Array | string => {
  const count = payload.byteLength >= countLength ? payload.getUint32(0, true) : -1;

  if (payload.byteLength !== countLength + count * valueLength) {
    return `A vector frame holds ${payload.byteLength} bytes, which does not match its count.`;
  }

  const values = new Float64Array(count);

  for (let index = 0; index < count; index += 1) {
    values[index] = payload.getFloat64(countLength + index * valueLength, true);
  }

  return values;
};

const readStatusFrame = (tag: 'done' | 'exit', payload: DataView): BridgeFrame | string => {
  const status = readStatus(payload);

  return typeof status === 'string' ? status : { _tag: tag, status };
};

const decodeFrame = (kind: number, payload: DataView): BridgeFrame | string => {
  switch (kind) {
    case frameKind.output: {
      return { _tag: 'output', text: decoder.decode(payload) };
    }

    case frameKind.vector: {
      const values = readVector(payload);

      return typeof values === 'string' ? values : { _tag: 'vector', values };
    }

    case frameKind.missing: {
      return { _tag: 'missing' };
    }

    case frameKind.done: {
      return readStatusFrame('done', payload);
    }

    case frameKind.exit: {
      return readStatusFrame('exit', payload);
    }

    default: {
      return `The bridge sent a frame of unknown kind ${kind}.`;
    }
  }
};

export const readBridgeFrames = (bytes: Uint8Array): BridgeFrameRead => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const frames: BridgeFrame[] = [];
  let offset = 0;

  while (bytes.length - offset >= headerLength) {
    const payloadLength = view.getUint32(offset, true);
    const end = offset + headerLength + payloadLength;

    if (end > bytes.length) {
      break;
    }

    const payload = new DataView(
      bytes.buffer,
      bytes.byteOffset + offset + headerLength,
      payloadLength,
    );

    const decoded = decodeFrame(view.getUint8(offset + kindOffset), payload);

    if (typeof decoded === 'string') {
      return { _tag: 'malformed', reason: decoded };
    }

    frames.push(decoded);
    offset = end;
  }

  return { _tag: 'read', frames, rest: bytes.subarray(offset) };
};
