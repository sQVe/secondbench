import { BufferAttribute, BufferGeometry, ExtrudeGeometry, Shape } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

import { exposedRings } from '../../../core/board.ts';
import { leadHalfWidth } from '../geometry.ts';
import type { Joint, Point } from '../geometry.ts';
import { capOverlap, gap } from '../parts/packages.ts';
import { local } from '../placement.ts';
import type { WetJoint } from './contacts.ts';
import type { DetailLevel } from './detail.ts';

type Height = (x: number, y: number, u: number, v: number) => number;

const heel = 0.32;
const toePosition = 0.62;
const footTop = 0.109;
const rows = 40;
const columns = 24;
const stride = columns + 1;
const dimensions = 3;
const inset = 0.001;
const precision = 5;

const segments = {
  full: { cap: 4, bevel: 3, curve: 24 },
  overview: { cap: 2, bevel: 2, curve: 8 },
};

const outsideCase = (points: Point[]) => {
  const visible: Point[] = [];
  let previous = points.at(-1);

  for (const p of points) {
    if (previous && previous.x < 0 !== p.x < 0) {
      const t = -previous.x / (p.x - previous.x);

      visible.push({ x: 0, y: previous.y + t * (p.y - previous.y) });
    }

    if (p.x >= 0) {
      visible.push(p);
    }

    previous = p;
  }

  return visible;
};

// Coordinates share the instance transform of the pin, with the pad in its actual footprint position.
export const land = (joint: WetJoint): Point[] => {
  const polygon = exposedRings(joint.pad)
    .flat()
    .map((point) => {
      const p = local(point, joint, -joint.angle);

      return {
        x: Number((p.x / joint.length).toFixed(precision)),
        y: Number((-p.y / joint.width).toFixed(precision)),
      };
    });

  const points = joint.padOwner !== undefined && !joint.foot ? outsideCase(polygon) : polygon;

  const first = points.reduce((best, p) => {
    const lower = p.x === best.x && p.y < best.y;

    return p.x < best.x || lower ? p : best;
  });

  const index = points.indexOf(first);

  return [...points.slice(index), ...points.slice(0, index)];
};

const bounds = (points: Point[]) => {
  const xs = points.map((point) => point.x);
  const start = Math.min(...xs);
  const length = Math.max(...xs) - start;

  return { start, length };
};

const span = (points: Point[], x: number) => {
  const cuts: number[] = [];
  let previous = points.at(-1);

  for (const point of points) {
    if (previous && previous.x > x !== point.x > x) {
      cuts.push(previous.y + ((point.y - previous.y) * (x - previous.x)) / (point.x - previous.x));
    }

    previous = point;
  }

  return { low: Math.min(...cuts), high: Math.max(...cuts) };
};

// The solder wets the entire land, climbing the bend and flowing down to the toe.
const height = (u: number, v: number) => {
  const film = 0.002;
  const heelRise = 0.12;
  const shoulder = 0.21;
  const shoulderLength = 0.14;
  const floor = 0.018;
  const wetHeight = 0.157;
  const neck = 0.34;
  const curvature = 3;
  const side = Math.abs(v * 2 - 1);
  const sideFall = Math.max(0, (side - neck) / (1 - neck));
  const toeFall = Math.max(0, (u - toePosition) / (1 - toePosition));
  const heelFall = Math.max(0, (shoulder - u) / shoulder);
  const fall = Math.min(1, Math.hypot(sideFall, toeFall + heelFall));
  const crown = wetHeight + heelRise * Math.exp(-(((u - shoulder) / shoulderLength) ** 2));
  const wet = Math.min(1, u * rows, (1 - u) * rows, v * columns, (1 - v) * columns);
  const slope = 1 - fall * fall;

  return film + wet * (floor + (crown - floor) * slope ** curvature);
};

export const endCap = (joint: Joint, level: DetailLevel): BufferGeometry => {
  const radius = 0.075;

  const length = joint.contactLength + capOverlap;

  const geometry = new RoundedBoxGeometry(
    length,
    joint.width,
    joint.depth,
    segments[level].cap,
    radius,
  );

  geometry.translate(length / 2 - capOverlap, 0, gap + joint.depth / 2);

  return geometry;
};

const capHeight = (joint: Joint, x: number, y: number, u: number, v: number) => {
  const film = 0.002;
  const base = 0.028;
  const climb = 0.72;
  const side = 0.5;
  const sideWidth = 0.14;
  const edge = joint.contactLength / joint.length;
  const toe = Math.max(0, x - edge) / Math.max(inset, 1 - edge);
  const flank = Math.max(0, Math.abs(y) - side) / sideWidth;
  const inner = Math.max(0, -x / edge);
  const shoulder = Math.max(0, 1 - inner) ** 2;
  const fall = Math.min(1, Math.hypot(toe, flank));
  const wet = Math.min(1, u * rows, (1 - u) * rows, v * columns, (1 - v) * columns);
  const curvature = 4;

  return film + wet * (base + joint.depth * climb * shoulder * (1 - fall) ** curvature);
};

const contactHeight = (
  foot: NonNullable<WetJoint['foot']>,
  x: number,
  y: number,
  u: number,
  v: number,
) => {
  const edge = Math.min(u, 1 - u, v, 1 - v);
  const film = 0.002;
  const base = 0.022;
  const radius = 0.35;
  const crest = 0.085;
  const spread = 0.18;
  const rounding = 0.085;
  const dx = Math.max(foot.left - x, x - foot.right) + rounding;
  const dy = Math.max(foot.bottom - y, y - foot.top) + rounding;

  const distance =
    Math.hypot(Math.max(0, dx), Math.max(0, dy)) + Math.min(0, Math.max(dx, dy)) - rounding;

  const transition = 0.07;
  const fall = (distance + Math.hypot(distance, transition)) / 2;
  const slope = Math.max(0, 1 - fall / radius);
  const reach = Math.min(1, edge / spread);
  const wet = reach * (2 - reach);

  return film + wet * (base + (foot.rise + crest) * slope ** 2);
};

const surfaceHeight = (joint: WetJoint, x: number, y: number, u: number, v: number) => {
  if (joint.foot) {
    return contactHeight(joint.foot, x, y, u, v);
  }

  return joint.profile === 'termination' ? capHeight(joint, x, y, u, v) : height(u, v);
};

// Keep the full slope of the rim, where reflections change fastest.
const sampleIndex = (size: number, intervals: number, index: number) => {
  const rim = 3;

  if (index < rim) {
    return index;
  }

  if (index > intervals - rim) {
    return size + index - intervals;
  }

  return rim + Math.round(((index - rim) * (size - 2 * rim)) / (intervals - 2 * rim));
};

const topology = ({ across, along }: { across: number; along: number }) => {
  const indices: number[] = [];

  for (let row = 1; row <= across; row++) {
    const left = sampleIndex(rows, across, row - 1) * stride;
    const right = sampleIndex(rows, across, row) * stride;

    for (let column = 1; column <= along; column++) {
      const low = sampleIndex(columns, along, column - 1);
      const high = sampleIndex(columns, along, column);

      indices.push(left + low, right + low, right + high, left + low, right + high, left + high);
    }
  }

  return new Uint16Array(indices);
};

const full = topology({ across: rows, along: columns });
const jointOverview = topology({ across: 20, along: 12 });
const landOverview = topology({ across: 12, along: 10 });

export const overview = (source: BufferGeometry, kind: 'joint' | 'land'): BufferGeometry => {
  const geometry = new BufferGeometry();

  for (const name of ['position', 'normal', 'uv']) {
    geometry.setAttribute(name, source.getAttribute(name));
  }

  const indices = kind === 'joint' ? jointOverview : landOverview;

  geometry.setIndex(new BufferAttribute(indices, 1));

  return geometry;
};

const grid = (points: Point[], sample: Height): BufferGeometry => {
  const { start, length } = bounds(points);
  const count = (rows + 1) * stride;
  const position = new BufferAttribute(new Float32Array(count * dimensions), dimensions);
  const uv = new BufferAttribute(new Float32Array(count * 2), 2);

  for (let row = 0; row <= rows; row++) {
    const u = row / rows;
    const x = start + length * (inset + u * (1 - 2 * inset));
    const { low, high } = span(points, x);

    for (let col = 0; col <= columns; col++) {
      const v = col / columns;
      const y = low + (high - low) * v;

      const z = sample(x, y, u, v);

      const i = row * stride + col;

      position.setXYZ(i, x, y, z);
      uv.setXY(i, u, v);
    }
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', uv);
  geometry.setIndex(new BufferAttribute(full, 1));
  geometry.computeVertexNormals();

  return geometry;
};

export const fillet = (points: Point[], joint: WetJoint): BufferGeometry =>
  grid(points, (x, y, u, v) => surfaceHeight(joint, x, y, u, v));

export const plating = (points: Point[]): BufferGeometry =>
  grid(points, (_x, _y, u, v) => {
    const film = 0.003;
    const crown = 0.034;
    const bevel = 0.08;
    const edge = Math.min(u, v, 1 - u, 1 - v);
    const roll = Math.min(1, edge / bevel);

    return film + crown * roll * (2 - roll) * (1 + Math.sin(Math.PI * u) * Math.sin(Math.PI * v));
  });

export const pin = (points: Point[], level: DetailLevel): BufferGeometry => {
  const { start, length } = bounds(points);
  const bend = start + heel * length;
  const end = start + toePosition * length;
  const shape = new Shape();
  const bevelThickness = 0.035;
  const half = leadHalfWidth - bevelThickness;
  const top = 0.36;
  const gauge = 0.08;
  const entry = -0.025;
  const curve = 0.45;
  const knee = 0.52;

  shape.moveTo(entry, top);
  shape.bezierCurveTo(bend * curve, top, bend * knee, footTop, bend, footTop);
  shape.lineTo(end, footTop);
  shape.lineTo(end, footTop - gauge);
  shape.lineTo(bend, footTop - gauge);
  shape.bezierCurveTo(bend * knee, footTop - gauge, bend * curve, top - gauge, entry, top - gauge);
  shape.closePath();

  const geometry = new ExtrudeGeometry(shape, {
    depth: 2 * half,
    bevelSegments: segments[level].bevel,
    bevelThickness,
    bevelSize: 0.012,
    curveSegments: segments[level].curve,
  });

  geometry.translate(0, 0, -half);
  geometry.rotateX(Math.PI / 2);

  return toCreasedNormals(geometry);
};
