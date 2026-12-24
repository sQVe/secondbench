import type { BufferGeometry } from 'three';
import { ExtrudeGeometry, Path, Shape } from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Part } from '../../../core/board.ts';
import { local, radians } from '../placement.ts';
import { box, coat } from './moulding.ts';
import type { packageBody } from './packages.ts';

type Body = NonNullable<ReturnType<typeof packageBody>>;

// The mouth faces local -Y before applying the measured footprint orientation.
const mouth = (width: number, depth: number, wall: number, kind: string) => {
  const w = width / 2 - wall;
  const h = depth / 2 - wall;
  const path = new Path();
  const bevel = 0.7;

  if (kind === 'straddle' || kind === 'type-c-shell') {
    path.moveTo(-w + h, -h);
    path.lineTo(w - h, -h);
    path.absarc(w - h, 0, h, -Math.PI / 2, Math.PI / 2, false);
    path.lineTo(-w + h, h);
    path.absarc(-w + h, 0, h, Math.PI / 2, Math.PI + Math.PI / 2, false);
  } else {
    const chamfer = kind === 'type-a-shell' || kind === 'micro-b-shell' ? h * bevel : 0;

    path.moveTo(-w + chamfer, -h);
    path.lineTo(w - chamfer, -h);

    if (chamfer) {
      path.lineTo(w, -h + chamfer);
    }

    path.lineTo(w, h);
    path.lineTo(-w, h);

    if (chamfer) {
      path.lineTo(-w, -h + chamfer);
    }
  }

  path.closePath();

  return path;
};

const stampedShell = (
  kind: string,
  width: number,
  length: number,
  depth: number,
  gauge: number,
) => {
  const rim = 0.025;
  const outer = mouth(width, depth, rim, kind);
  const outline = new Shape(outer.getPoints());

  outline.holes.push(mouth(width, depth, gauge - rim, kind));

  const shell = new ExtrudeGeometry(outline, {
    depth: length - 2 * rim,
    bevelSegments: 2,
    bevelThickness: rim,
    bevelSize: rim,
  });

  const finishName = kind === 'socket-lip' ? 'moulding' : 'tin';

  shell.rotateX(Math.PI / 2).translate(0, length / 2 - rim, 0);

  return coat(toCreasedNormals(shell), finishName);
};

const hdmiTongue = (width: number, length: number, depth: number) => {
  const shelf = { width: 0.72, length: 0.64, height: 0.13, center: -0.11 };
  const gauge = 0.048;
  const pitch = 0.5;
  const pins = 19;
  const tipLength = length * shelf.length;
  const thickness = depth * shelf.height;
  const base = box(width * shelf.width, tipLength, thickness, 'dark');
  const parts = [base.translate(0, length * shelf.center, 0)];

  for (let i = 0; i < pins; i++) {
    const pin = box(pitch / 2, tipLength / 2, gauge, 'gold');
    const side = i % 2 === 0 ? 1 : -1;

    parts.push(pin.translate((i - (pins - 1) / 2) * pitch, -tipLength / 2, (side * thickness) / 2));
  }

  return mergeGeometries(parts);
};

const typeC = { width: 6.69, thickness: 0.7, inner: 6, pitch: 0.5, outer: 2.75 };
const microB = { width: 4.75, thickness: 0.58, inner: 5, pitch: 0.65, outer: 0 };

const usbTongue = (length: number, reversible: boolean) => {
  const { width, thickness, inner, pitch, outer } = reversible ? typeC : microB;
  const contacts = Array.from({ length: inner }, (_, i) => (i - (inner - 1) / 2) * pitch);

  if (outer > 0) {
    contacts.push(-outer, outer);
  }

  const strip = 0.22;
  const gauge = 0.035;
  const depthFraction = 0.32;
  const extension = length * depthFraction;
  const tongue = box(width, extension * 2, thickness, 'dark');
  const parts = [tongue];

  for (const side of reversible ? [-1, 1] : [-1]) {
    for (const x of contacts) {
      const finger = box(strip, extension, gauge, 'gold');

      parts.push(finger.translate(x, -extension / 2 + strip, (side * thickness) / 2));
    }
  }

  return mergeGeometries(parts);
};

const jack = (width: number, length: number, depth: number, gauge: number) => {
  const socketWidth = 12;
  const slot = 7;
  const pitch = 1.02;
  const count = 8;
  const ridge = 0.38;
  const insert = 0.75;
  const wall = (width - socketWidth) / 2 - gauge;
  const floor = (depth - slot) / 2;
  const start = depth / 2 - gauge;
  const parts = [];

  for (const sign of [-1, 1]) {
    const side = box(wall, length, depth - 2 * gauge, 'dark');

    parts.push(side.translate((sign * (socketWidth + wall)) / 2, 0, 0));
    const panel = box(socketWidth, length, floor - gauge, 'moulding');

    parts.push(panel.translate(0, 0, sign * (start - (floor - gauge) / 2)));
  }

  const slope = 0.16;

  for (let i = 0; i < count; i++) {
    const pin = box(ridge, length * insert, ridge, 'gold');

    pin.rotateX(slope);
    parts.push(pin.translate((i - (count - 1) / 2) * pitch, 0, -slot / 2 + 1));
  }

  return mergeGeometries(parts);
};

const portInterior = (
  body: Body,
  part: Part,
  depth: number,
  width: number,
  length: number,
  gauge: number,
) => {
  const parts: BufferGeometry[] = [];
  const kind = body.evidence;

  if (kind === 'socket-lip' && body.pitch !== undefined) {
    const ridge = 0.37;

    const centers = part.pads
      .map((pad) => {
        const p = local(pad, part, radians(part.angle));
        const slot = body.axis === 0 ? body.offset - p.y : p.x - (body.offsetX ?? 0);

        return slot * (body.opening ?? 1);
      })
      .toSorted((a, b) => a - b);

    for (const [i, x] of centers.entries()) {
      const previous = centers[i - 1];

      if (previous !== undefined) {
        const wall = box(ridge, length, depth - 2 * gauge);

        parts.push(wall.translate((previous + x) / 2, 0, 0));
      }
    }
  } else if (kind === 'type-a-shell') {
    parts.push(hdmiTongue(width, length, depth));
  } else if (kind === 'modular-jack') {
    parts.push(jack(width, length, depth, gauge));
  } else if (kind === 'type-c-shell' || kind === 'micro-b-shell') {
    parts.push(usbTongue(length, kind === 'type-c-shell'));
  }

  return parts;
};

const backstop = (kind: string, width: number, length: number, depth: number, gauge: number) => {
  const seat = 0.45;
  const inset = 0.01;
  const inner = mouth(width, depth, gauge - inset, kind);

  const block = new ExtrudeGeometry(new Shape(inner.getPoints()), {
    depth: length * seat,
    bevelEnabled: false,
  });

  block.rotateX(Math.PI / 2).translate(0, length / 2 - inset, 0);

  return coat(block, 'dark');
};

const portRotation = (across: boolean, sign: number) => {
  if (across) {
    return (sign * Math.PI) / 2;
  }

  return sign < 0 ? Math.PI : 0;
};

export const port = (body: Body, depth: number, part: Part): BufferGeometry => {
  const across = body.axis === 0;
  const width = across ? body.height : body.width;
  const length = across ? body.width : body.height;
  const sign = body.opening ?? 1;
  const kind = body.evidence ?? '';
  const plug = kind === 'straddle';
  const dimensions = { sheet: 0.19, wall: 0.3 };
  const gauge = kind === 'card-frame' || plug ? dimensions.sheet : dimensions.wall;
  const shell = stampedShell(kind, width, length, depth, gauge);

  const parts = [
    shell,
    backstop(kind, width, length, depth, gauge),
    ...portInterior(body, part, depth, width, length, gauge),
  ];

  const theta = portRotation(across, sign);

  return mergeGeometries(parts).rotateZ(theta);
};
