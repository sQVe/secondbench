import type { BufferGeometry } from 'three';
import { Color, Float32BufferAttribute } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const finish = {
  moulding: { hex: '#222429', roughness: 0.64, metalness: 0.02 },
  dark: { hex: '#101116', roughness: 0.72, metalness: 0.02 },
  sleeve: { hex: '#142033', roughness: 0.37, metalness: 0.08 },
  board: { hex: '#202d2a', roughness: 0.48, metalness: 0.08 },
  tin: { hex: '#c3c4c0', roughness: 0.38, metalness: 0.79 },
  gold: { hex: '#d0ad66', roughness: 0.34, metalness: 0.83 },
  winding: { hex: '#a35b2d', roughness: 0.41, metalness: 0.7 },
  ceramic: { hex: '#dbd6ca', roughness: 0.52, metalness: 0.04 },
  resin: { hex: '#cc8838', roughness: 0.47, metalness: 0.02 },
} as const;

export type Finish = keyof typeof finish;

export const coat = (source: BufferGeometry, material: Finish): BufferGeometry => {
  const geometry = source.index ? source.toNonIndexed() : source;
  const { hex, roughness, metalness } = finish[material];
  const color = new Color(hex);
  const count = geometry.getAttribute('position').count;
  const channels = 3;
  const rgb = new Float32BufferAttribute(new Float32Array(count * channels), channels);
  const values = new Float32BufferAttribute(new Float32Array(count * 2), 2);

  for (let i = 0; i < count; i++) {
    rgb.setXYZ(i, color.r, color.g, color.b);
    values.setXY(i, roughness, metalness);
  }

  geometry.setAttribute('color', rgb);
  geometry.setAttribute('surfaceFinish', values);

  return geometry;
};

export const box = (
  width: number,
  height: number,
  depth: number,
  material: Finish = 'moulding',
): BufferGeometry => {
  const rounding = 0.07;

  return coat(new RoundedBoxGeometry(width, height, depth, 1, rounding), material);
};
