import { BufferAttribute, DataTexture, LinearFilter, SRGBColorSpace } from 'three';
import type { BufferGeometry } from 'three';

import type { Board } from '../../../core/board.ts';

type Asset = Board['meshes'][string];
const size = 256;
const dimensions = 2;
const channels = 4;

const rings = [
  { radius: 0, r: 3, g: 10, b: 12 },
  { radius: 0.26, r: 5, g: 22, b: 19 },
  { radius: 0.36, r: 8, g: 12, b: 14 },
  { radius: 0.405, r: 123, g: 108, b: 95 },
  { radius: 0.44, r: 252, g: 240, b: 235 },
  { radius: 0.49, r: 85, g: 64, b: 59 },
  { radius: 0.52, r: 225, g: 207, b: 199 },
  { radius: 0.59, r: 248, g: 246, b: 245 },
  { radius: 0.68, r: 112, g: 106, b: 106 },
  { radius: 0.77, r: 48, g: 36, b: 34 },
  { radius: 0.92, r: 39, g: 26, b: 24 },
  { radius: 1, r: 113, g: 103, b: 100 },
] as const;

const glint = (x: number, y: number, r: number) => Math.exp(-(x * x + y * y) / (r * r));

// The upper tile spans the raised face. The lower tile holds the recessed window.
const panelShade = (x: number, y: number) => {
  const radius = 0.12;
  const edge = 0.035;
  const dx = Math.abs(x) - 1 + radius;
  const dy = Math.abs(y) - 1 + radius;
  const d = Math.hypot(Math.max(0, dx), Math.max(0, dy)) + Math.min(0, Math.max(dx, dy)) - radius;
  const grain = 4;
  const frequency = 173;
  const satin = 63;
  const sheen = 12;
  const rim = 190;
  const metal = satin + sheen * (x - y) + grain * Math.sin(frequency * y);

  return metal + rim * Math.exp(-((d / edge) ** 2));
};

const optics = () => {
  const data = new Uint8ClampedArray(size * size * channels * 2);
  const white = 255;
  const offset = 0.16;
  const spot = 0.09;
  const reflection = 0.34;
  const haze = 0.16;
  const strength = 0.38;

  for (let i = 0; i < size * size; i++) {
    const x = ((i % size) * 2) / (size - 1) - 1;
    const y = (Math.floor(i / size) * 2) / (size - 1) - 1;
    const radius = Math.hypot(x, y);
    const index = rings.findIndex((stop) => stop.radius >= radius);
    const a = rings[index - 1];
    const b = rings[index];
    const pixel = i * channels;

    data.fill(white, pixel, pixel + channels);
    const panel = pixel + size * size * channels;

    data.fill(panelShade(x, y), panel, panel + channels - 1);
    data[panel + channels - 1] = white;

    if (!a || !b) {
      continue;
    }

    const t = (radius - a.radius) / (b.radius - a.radius);

    const shine = glint(x + offset, y - offset, spot) + glint(x - reflection, y + spot, haze);

    const sheen = 1 + strength * Math.sin(2 * Math.atan2(y, x) + Math.PI / 2);

    for (const [j, channel] of (['r', 'g', 'b'] as const).entries()) {
      data[pixel + j] = (a[channel] * (1 - t) + b[channel] * t) * sheen + white * shine;
    }
  }

  const texture = new DataTexture(new Uint8Array(data.buffer), size, size * 2);

  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;

  return texture;
};

export const finishMap = (geometry: BufferGeometry, asset: Asset, back: boolean): DataTexture => {
  const p = geometry.getAttribute('position');
  const n = geometry.getAttribute('normal');
  const uv = new BufferAttribute(new Float32Array(p.count * dimensions), dimensions);
  const epsilon = 0.0001;
  const half = 0.5;
  const window = asset.window;

  if (window) {
    const x = back ? -window.x : window.x;

    for (let i = 0; i < p.count; i++) {
      if (Math.abs(p.getZ(i) - window.z) > epsilon || n.getZ(i) < 1 - epsilon) {
        continue;
      }

      const dx = p.getX(i) - x;
      const dy = p.getY(i) - window.y;

      if (Math.hypot(dx, dy) <= window.radius + epsilon) {
        uv.setXY(
          i,
          half + (half * dx) / window.radius,
          (half + (half * dy) / window.radius) * half,
        );
      }
    }
  }

  for (const [index, u, v] of asset.panelUV ?? []) {
    if (index !== undefined && u !== undefined && v !== undefined) {
      uv.setXY(index, u, half + (half * (v * (size - 1) + half)) / size);
    }
  }

  geometry.setAttribute('uv', uv);

  return optics();
};
