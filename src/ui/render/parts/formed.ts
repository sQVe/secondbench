import type { BufferGeometry } from 'three';
import {
  CylinderGeometry,
  ExtrudeGeometry,
  LatheGeometry,
  Path,
  Shape,
  TorusGeometry,
  Vector2,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Part } from '../../../core/board.ts';
import { local, radians } from '../placement.ts';
import { box, coat } from './moulding.ts';
import type { Finish } from './moulding.ts';
import type { packageBody } from './packages.ts';
import { port } from './ports.ts';
import { surfaceCan } from './terminations.ts';

type Body = NonNullable<ReturnType<typeof packageBody>>;

const circleSegments = 48;

const resistorNetwork = (body: Body, depth: number, part: Part) => {
  const vertical = body.axis === 1;
  const pitch = body.pitch ?? 1;
  const overlap = 0.125;
  const lip = Math.min(depth, pitch) * overlap;
  const length = Math.min(pitch, depth) / 2;
  const coverage = 0.52;
  const width = pitch * coverage;

  const coreWidth = vertical ? body.width : body.width - lip;
  const coreHeight = vertical ? body.height - lip : body.height;
  const core = box(coreWidth, coreHeight, depth - lip, 'dark');
  const bandWidth = vertical ? width : length;
  const bandHeight = vertical ? length : width;
  const along = vertical ? body.width : body.height;
  const limit = (along - width) / 2;
  const parts = [core];

  for (const pad of part.pads) {
    const localPad = local(pad, part, radians(part.angle));
    const x = localPad.x - (body.offsetX ?? 0);
    const y = body.offset - localPad.y;
    const position = vertical ? x : y;
    const slot = Math.max(-limit, Math.min(limit, position));
    const u = vertical ? slot : (Math.sign(x) * (body.width - length)) / 2;
    const v = vertical ? (Math.sign(y) * (body.height - length)) / 2 : slot;
    const band = box(bandWidth, bandHeight, depth, 'tin');

    parts.push(band.translate(u, v, 0));
  }

  return mergeGeometries(parts);
};

const disk = (radius: number, depth: number, z: number, material: Finish) => {
  const cylinder = new CylinderGeometry(radius, radius, depth, circleSegments);

  cylinder.rotateX(Math.PI / 2).translate(0, 0, z);

  return coat(cylinder, material);
};

const radialBead = (body: Body, depth: number) => {
  const radius = body.width / 2;
  const top = depth / 2;
  const segments = 16;
  const profile = [new Vector2(0, -top)];

  for (let i = 0; i <= segments; i++) {
    const theta = Math.PI * (i / segments) - Math.PI / 2;

    profile.push(new Vector2(radius * Math.cos(theta), top * Math.sin(theta)));
  }

  const bead = new LatheGeometry(profile, circleSegments);

  return coat(bead.rotateX(Math.PI / 2), 'resin');
};

const radial = (body: Body, depth: number) => {
  const r = body.width / 2;
  const neckRatio = 0.09;
  const lowerCrease = 3;
  const shoulder = 4;
  const neck = r * neckRatio;
  const top = depth / 2;

  const sleeve = new LatheGeometry(
    [
      new Vector2(0, -top),
      new Vector2(r - neck, -top),
      new Vector2(r, -top + neck),
      new Vector2(r, -top + neck * 2),
      new Vector2(r - neck, -top + neck * lowerCrease),
      new Vector2(r, -top + neck * shoulder),
      new Vector2(r, top - neck),
      new Vector2(r - neck, top),
      new Vector2(r - neck * 2, top),
      new Vector2(r - neck * 2, top - neck),
    ],
    circleSegments,
  );

  const parts = [
    coat(sleeve.rotateX(Math.PI / 2), 'sleeve'),
    disk(r - neck, neck, top - neck, 'tin'),
  ];

  const ventWidth = 0.055;
  const vents = 3;
  const scoreFraction = 0.6;
  const score = r * scoreFraction;

  for (let i = 0; i < vents; i++) {
    const line = box(ventWidth, score, ventWidth, 'moulding').translate(
      0,
      score / 2,
      top - neck / 2,
    );

    parts.push(line.rotateZ((i * Math.PI * 2) / vents));
  }

  return mergeGeometries(parts);
};

const surfaceMounted = (body: Body, depth: number, part: Part) => {
  const name = part.package.slice(part.package.lastIndexOf(':') + 1);
  const can = surfaceCan(body, name);

  if (!can) {
    return undefined;
  }

  const baseFraction = 0.15;
  const base = depth * baseFraction;

  const seat = box(body.width, body.height, base, 'moulding').translate(0, 0, (base - depth) / 2);
  const sleeve = disk(can.width / 2, depth - base, base / 2, 'tin');

  return mergeGeometries([seat, sleeve]);
};

const choke = (body: Body, depth: number) => {
  const r = Math.min(body.width, body.height) / 2;
  const capFraction = 0.2;
  const coreFraction = 0.82;
  const turnRadius = 0.48;
  const segments = 8;
  const overlap = 0.75;
  const tabFraction = 0.24;
  const cap = depth * capFraction;

  const parts = [
    disk(r, cap, (depth - cap) / 2, 'moulding'),
    disk(r, cap, -(depth - cap) / 2, 'moulding'),
    disk(r * coreFraction, depth - cap, 0, 'dark'),
  ];

  const turns = 5;
  const wire = (depth - 2 * cap) / turns;

  for (let i = 0; i < turns; i++) {
    const coil = new TorusGeometry(r - wire, wire * turnRadius, segments, circleSegments);

    parts.push(coat(coil.translate(0, 0, wire * (i - (turns - 1) / 2)), 'winding'));
  }

  const vertical = body.axis === 1;
  const along = vertical ? body.height : body.width;
  const across = vertical ? body.width : body.height;
  const length = along / 2 - r * overlap;

  for (const sign of [-1, 1]) {
    const tab = box(length, across * tabFraction, cap, 'tin');
    const center = (sign * (along - length)) / 2;

    tab.translate(center, 0, (cap - depth) / 2);

    if (vertical) {
      tab.rotateZ(Math.PI / 2);
    }

    parts.push(tab);
  }

  return mergeGeometries(parts);
};

const radioShield = (body: Body, clearance: number) => {
  const nominal = { width: 15.8, height: 17.6, antenna: 6.19 };
  const antenna = body.antenna ?? nominal.antenna;
  const alongX = body.axis === 0;
  const span = alongX ? body.height : body.width;
  const length = alongX ? body.width : body.height;
  const width = body.antenna === undefined ? nominal.width : span - 2 * clearance;
  const height = body.antenna === undefined ? nominal.height : length - antenna - 2 * clearance;
  const setback = body.antenna === undefined ? antenna - (length - height) / 2 : antenna / 2;
  const center = (body.opening ?? 1) * setback;

  return alongX
    ? { width: height, height: width, x: center, y: 0 }
    : { width, height, x: 0, y: -center };
};

const radioCan = (body: Body, clearance: number, cover: number) => {
  const { width, height, x, y } = radioShield(body, clearance);

  return cover > 0 ? [box(width, height, cover, 'tin').translate(x, y, 0)] : [];
};

const radio = (body: Body, depth: number, part: Part) => {
  const laminate = 0.8;
  const clearance = body.pitch ?? 1;
  const cover = depth - laminate;
  const base = box(body.width, body.height, laminate, 'board').translate(0, 0, -cover / 2);
  const can = radioCan(body, clearance, cover).map((lid) => lid.translate(0, 0, laminate / 2));
  const parts = [base, ...can];

  if (body.evidence === 'module-grid') {
    return mergeGeometries(parts);
  }

  const active = new Set(body.solderIds);
  const landFraction = 0.7;
  const maximum = 0.85;
  const landWidth = Math.min(maximum, landFraction * clearance);

  for (const pad of part.pads) {
    if (!active.has(pad.id)) {
      continue;
    }

    const p = local(pad, part, radians(part.angle));
    const x = p.x - (body.offsetX ?? 0);
    const v = body.offset - p.y;
    const side = Math.abs(x) > body.width / 2 - 1;

    if (!side && Math.abs(v) < body.height / 2 - 1) {
      continue;
    }

    const u = side ? (Math.sign(x) * body.width) / 2 : x;
    const t = side ? v : (Math.sign(v) * body.height) / 2;
    const lip = 0.11;
    const width = side ? lip : landWidth;
    const length = side ? landWidth : lip;
    const contact = box(width, length, laminate, 'gold');

    parts.push(contact.translate(u, t, -cover / 2));
  }

  return mergeGeometries(parts);
};

const spring = (body: Body, depth: number, part: Part) => {
  const corners = 5;
  const blades = part.layout?.fabrication.filter((line) => line.length === corners) ?? [];

  if (blades.length !== 2) {
    return undefined;
  }

  const gauge = 0.15;

  const strips = blades.map((line, i) => {
    const xs = line.map((p) => p.x);
    const ys = line.map((p) => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    const length = Math.max(...xs) - x;
    const width = Math.max(...ys) - y;
    const z = ((i === 0 ? -1 : 1) * (depth - gauge)) / 2;

    return box(length, width, gauge, 'gold').translate(
      x + length / 2 - (body.offsetX ?? 0),
      body.offset - y - width / 2,
      z,
    );
  });

  const overlap = 0.19;
  const join = box(body.width * overlap, body.height * 2 * overlap, depth, 'gold');

  return mergeGeometries([...strips, join]);
};

const socket = (body: Body, depth: number) => {
  const { width, height } = body;
  const baseFraction = 0.23;
  const wallFraction = 0.105;
  const floor = depth * baseFraction;
  const wall = Math.min(width, height) * wallFraction;
  const material = body.kind === 'header' ? 'moulding' : 'ceramic';
  const parts = [box(width, height, floor, material).translate(0, 0, (floor - depth) / 2)];

  for (const side of [-1, 1]) {
    const end = box(wall, height, depth, material);

    parts.push(end.translate((side * (width - wall)) / 2, 0, 0));
    const bar = box(width - 2 * wall, wall, depth, material);

    parts.push(bar.translate(0, (side * (height - wall)) / 2, 0));
  }

  return mergeGeometries(parts);
};

const receptacle = (body: Body, depth: number, part: Part) => {
  const vertical = body.axis === 1;
  const pitch = body.pitch ?? 1;
  const rows = body.rows ?? 1;
  const spacing = body.spacing ?? pitch;
  const count = part.pads.length / rows;
  const w = (vertical ? body.height : body.width) / 2;
  const h = (vertical ? body.width : body.height) / 2;
  const side = 0.21;
  const r = pitch * side;

  const wall = new Shape([
    new Vector2(-w, -h),
    new Vector2(-w, h),
    new Vector2(w, h),
    new Vector2(w, -h),
  ]);

  for (let i = 0; i < rows; i++) {
    const x = (i - (rows - 1) / 2) * spacing;

    for (let j = 0; j < count; j++) {
      const y = (j - (count - 1) / 2) * pitch;

      wall.holes.push(
        new Path([
          new Vector2(x - r, y - r),
          new Vector2(x + r, y - r),
          new Vector2(x + r, y + r),
          new Vector2(x - r, y + r),
        ]),
      );
    }
  }

  const rim = 0.03;

  const profile = new ExtrudeGeometry(wall, {
    depth: depth - 2 * rim,
    bevelSegments: 2,
    bevelThickness: rim,
    bevelSize: rim,
  });

  const angle = vertical ? Math.PI / 2 : 0;

  profile.rotateZ(angle).translate(0, 0, rim - depth / 2);

  return coat(profile, 'moulding');
};

const connectors = (part: Part, body: Body, depth: number) => {
  const kind = body.evidence ?? '';

  if (kind === 'vertical-grid' && body.kind === 'socket') {
    return receptacle(body, depth, part);
  }

  if (
    [
      'socket-lip',
      'straddle',
      'card-frame',
      'modular-jack',
      'type-c-shell',
      'micro-b-shell',
      'type-a-shell',
    ].includes(kind)
  ) {
    return port(body, depth, part);
  }

  if (kind === 'shrouded-grid' || kind === 'top-entry') {
    return socket(body, depth);
  }

  return undefined;
};

const drilledCase = (body: Body, depth: number) => {
  switch (body.evidence ?? '') {
    case 'radial-can':
      return radial(body, depth);
    case 'radial-bead':
      return radialBead(body, depth);
    case 'drilled-fab-round':
    case 'drilled-silk-round':
      return disk(body.width / 2, depth, 0, 'moulding');
    default:
      return undefined;
  }
};

export const formedCase = (part: Part, body: Body, depth: number): BufferGeometry | undefined => {
  if (body.kind === 'socket' || body.kind === 'plug' || body.kind === 'header') {
    return connectors(part, body, depth);
  }

  if (body.kind === 'module') {
    return radio(body, depth, part);
  }

  if (body.kind === 'array') {
    return resistorNetwork(body, depth, part);
  }

  if (body.kind === 'through') {
    return drilledCase(body, depth);
  }

  switch (body.evidence ?? '') {
    case 'spring-arms':
      return spring(body, depth, part);
    case 'surface-can':
      return surfaceMounted(body, depth, part);
    case 'recessed-sides':
      return choke(body, depth);
    default:
      return undefined;
  }
};
