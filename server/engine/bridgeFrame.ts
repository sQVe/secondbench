export type BridgeFrame =
  | { readonly _tag: 'output'; readonly text: string }
  | { readonly _tag: 'vector'; readonly name: string; readonly values: Float64Array }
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
const frameKind = { output: 1, vector: 2, done: 4, exit: 5 } as const;
const kindOffset = 4;
const headerLength = 5;
const statusLength = 4;
const lengthLength = 4;
const countLength = 4;
const valueLength = 8;
const asciiLimit = 128;
const decoder = new TextDecoder();

// Vector names from ngspice are short ASCII identifiers, so avoiding TextDecoder on ASCII cuts
// vector-reply decoding time by more than half.
const decodeAsciiOrUtf8 = (bytes: Uint8Array, start: number, length: number): string => {
  let result = '';

  for (let index = 0; index < length; index += 1) {
    const code = bytes[start + index] ?? asciiLimit;

    if (code >= asciiLimit) {
      return decoder.decode(bytes.subarray(start, start + length));
    }

    result += String.fromCharCode(code);
  }

  return result;
};

const readStatus = (view: DataView, offset: number, length: number): number | string =>
  length === statusLength
    ? view.getInt32(offset, true)
    : `A status frame holds ${length} bytes, not ${statusLength}.`;

const readVectorValues = (
  view: DataView,
  payloadOffset: number,
  payloadLength: number,
  countOffset: number,
): Float64Array | string => {
  const count = view.getUint32(payloadOffset + countOffset, true);
  const valuesOffset = countOffset + countLength;

  if (payloadLength !== valuesOffset + count * valueLength) {
    return `A vector frame holds ${payloadLength} bytes, which does not match its count.`;
  }

  const values = new Float64Array(count);
  const baseOffset = payloadOffset + valuesOffset;

  for (let index = 0; index < count; index += 1) {
    values[index] = view.getFloat64(baseOffset + index * valueLength, true);
  }

  return values;
};

const readVector = (
  view: DataView,
  bytes: Uint8Array,
  payloadOffset: number,
  payloadLength: number,
): BridgeFrame | string => {
  if (payloadLength < lengthLength) {
    return 'A vector frame holds too few bytes for its name length.';
  }

  const nameLength = view.getUint32(payloadOffset, true);
  const countOffset = lengthLength + nameLength;

  if (payloadLength < countOffset) {
    return 'A vector frame name runs past its payload.';
  }

  if (payloadLength < countOffset + countLength) {
    return 'A vector frame leaves no room for its count.';
  }

  const values = readVectorValues(view, payloadOffset, payloadLength, countOffset);

  if (typeof values === 'string') {
    return values;
  }

  const nameStart = payloadOffset + lengthLength;

  return { _tag: 'vector', name: decodeAsciiOrUtf8(bytes, nameStart, nameLength), values };
};

const readStatusFrame = (
  tag: 'done' | 'exit',
  view: DataView,
  payloadOffset: number,
  payloadLength: number,
): BridgeFrame | string => {
  const status = readStatus(view, payloadOffset, payloadLength);

  return typeof status === 'string' ? status : { _tag: tag, status };
};

const decodeFrame = (
  view: DataView,
  bytes: Uint8Array,
  frameOffset: number,
  payloadLength: number,
): BridgeFrame | string => {
  const kind = view.getUint8(frameOffset + kindOffset);
  const payloadOffset = frameOffset + headerLength;

  switch (kind) {
    case frameKind.output: {
      const textBytes = bytes.subarray(payloadOffset, payloadOffset + payloadLength);

      return { _tag: 'output', text: decoder.decode(textBytes) };
    }

    case frameKind.vector: {
      return readVector(view, bytes, payloadOffset, payloadLength);
    }

    case frameKind.done: {
      return readStatusFrame('done', view, payloadOffset, payloadLength);
    }

    case frameKind.exit: {
      return readStatusFrame('exit', view, payloadOffset, payloadLength);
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

    const decoded = decodeFrame(view, bytes, offset, payloadLength);

    if (typeof decoded === 'string') {
      return { _tag: 'malformed', reason: decoded };
    }

    frames.push(decoded);
    offset = end;
  }

  return { _tag: 'read', frames, rest: bytes.subarray(offset) };
};
