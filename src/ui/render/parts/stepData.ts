import type { Board } from '../../../core/board.ts';

type Asset = Board['meshes'][string];

export interface StepData {
  readonly positions: Float32Array;
  readonly normals: Int8Array;
  readonly colors: Uint8Array;
  readonly terminals: Uint8Array;
  readonly indices: Uint16Array | Uint32Array;
  readonly primitives: Uint32Array;
  readonly materials: Asset['materials'];
}

const codec: Uint8ArrayConstructor & {
  fromBase64?: (value: string) => Uint8Array<ArrayBuffer>;
} = Uint8Array;

const bytes = (text: string) => {
  if (codec.fromBase64) {
    return codec.fromBase64(text);
  }

  const decoded = atob(text);
  const buffer = new Uint8Array(decoded.length);

  for (let i = 0; i < decoded.length; i++) {
    buffer[i] = decoded.charCodeAt(i);
  }

  return buffer;
};

const dimensions = 3;
const indexLimit = 65535;
const maximumNormal = 127;

const indicesFor = (text: string, count: number) => {
  const values = new Uint32Array(bytes(text).buffer);

  if (values.length % dimensions !== 0 || values.some((index) => index >= count)) {
    throw new RangeError('STEP index outside vertex buffer');
  }

  return count <= indexLimit ? new Uint16Array(values) : values;
};

// A visual tint or a material edit must never turn a plastic surface into a probe contact.
const terminalMask = (colors: Uint8Array, finish: string) => {
  const terminals = new Uint8Array(colors.length / dimensions);

  if (!/^[0-9a-f]{6}$/u.test(finish)) {
    return terminals;
  }

  const radix = 16;
  const target = Number.parseInt(finish, radix);
  const green = 256;
  const red = 65536;

  for (let i = 0; i < terminals.length; i++) {
    const start = i * dimensions;

    const rgb =
      (colors[start] ?? 0) * red + (colors[start + 1] ?? 0) * green + (colors[start + 2] ?? 0);

    terminals[i] = Number(rgb === target);
  }

  return terminals;
};

const mirror = (positions: Float32Array, normals: Int8Array, indices: StepData['indices']) => {
  for (let i = 0; i < positions.length; i += dimensions) {
    positions[i] = -(positions[i] ?? 0);
    normals[i] = Math.min(maximumNormal, -(normals[i] ?? 0));
  }

  for (let i = 0; i < indices.length; i += dimensions) {
    const first = indices[i] ?? 0;

    indices[i] = indices[i + 1] ?? 0;
    indices[i + 1] = first;
  }
};

export const decodeStep = (asset: Asset, back: boolean): StepData => {
  const positions = new Float32Array(bytes(asset.positions).buffer);
  const normals = new Int8Array(bytes(asset.normals).buffer);
  const colors = bytes(asset.colors);

  if (
    positions.length % dimensions !== 0 ||
    normals.length !== positions.length ||
    colors.length !== positions.length
  ) {
    throw new RangeError('Inconsistent STEP vertex attributes');
  }

  const indices = indicesFor(asset.indices, positions.length / dimensions);

  if (back) {
    mirror(positions, normals, indices);
  }

  const tint = asset.estimatedColors === undefined ? colors : bytes(asset.estimatedColors);

  if (tint.length !== colors.length) {
    throw new RangeError('Inconsistent STEP tint');
  }

  const primitives =
    asset.primitives === undefined
      ? new Uint32Array()
      : new Uint32Array(bytes(asset.primitives).buffer);

  return {
    positions,
    normals,
    colors: tint,
    terminals: terminalMask(colors, asset.terminalFinish),
    indices,
    primitives,
    materials: asset.materials,
  };
};
