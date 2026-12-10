const frameHeaderBytes = 5;
const kindOffset = 4;
const uint32Bytes = 4;
const float64Bytes = 8;
const encoder = new TextEncoder();

export const bridgeFrameKind = { output: 1, vector: 2, done: 4, exit: 5 } as const;

export const encodeBridgeFrame = (kind: number, payload: Uint8Array): Uint8Array => {
  const bytes = new Uint8Array(frameHeaderBytes + payload.length);
  const view = new DataView(bytes.buffer);

  view.setUint32(0, payload.length, true);
  view.setUint8(kindOffset, kind);
  bytes.set(payload, frameHeaderBytes);

  return bytes;
};

export const encodeInt32Payload = (value: number): Uint8Array => {
  const bytes = new Uint8Array(uint32Bytes);

  new DataView(bytes.buffer).setInt32(0, value, true);

  return bytes;
};

export const encodeVectorPayload = (name: string, values: readonly number[]): Uint8Array => {
  const nameBytes = encoder.encode(name);
  const valuesOffset = uint32Bytes + nameBytes.length + uint32Bytes;
  const bytes = new Uint8Array(valuesOffset + values.length * float64Bytes);
  const view = new DataView(bytes.buffer);

  view.setUint32(0, nameBytes.length, true);
  bytes.set(nameBytes, uint32Bytes);
  view.setUint32(uint32Bytes + nameBytes.length, values.length, true);

  for (const [index, value] of values.entries()) {
    view.setFloat64(valuesOffset + index * float64Bytes, value, true);
  }

  return bytes;
};

export const concatBridgeBytes = (...parts: readonly Uint8Array[]): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;

  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }

  return bytes;
};
