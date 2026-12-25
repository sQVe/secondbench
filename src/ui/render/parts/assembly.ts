import type { BufferGeometry, Intersection, Object3D, MeshStandardMaterial } from 'three';
import {
  ExtrudeGeometry,
  CylinderGeometry,
  Shape,
  Vector2,
  CanvasTexture,
  InstancedMesh,
  Matrix4,
  SRGBColorSpace,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { footprintKey } from '../../../core/board.ts';
import type { Board, Pad, Part } from '../../../core/board.ts';
import { packagePrint } from '../board/finish.ts';
import { openCase } from '../openings.ts';
import { placement, local, radians } from '../placement.ts';
import type { Tail } from '../solder/tails.ts';
import { edgeMetal } from './edges.ts';
import { formedCase } from './formed.ts';
import { headerMetal } from './headers.ts';
import { printKey, resolvePlacement } from './markings.ts';
import { componentMaterial, verticalLed } from './materials.ts';
import { packageBody, bodyDepth, buttonRadius, coreSize, elevation, seated } from './packages.ts';
import { buttonTravel as travel } from './thickness.ts';

type Body = NonNullable<ReturnType<typeof packageBody>>;
type Mark = Board['markings'][number];

interface Batch {
  body: Body;
  mark: Mark | undefined;
  first: Part;
  parts: Part[];
}

const owners = new WeakMap<Object3D, readonly Part[]>();
// Metal that carries the contact of a pad. Pins that are only inferred cover a contact but name none.
const leads = new WeakMap<Object3D, readonly (Pad | undefined)[]>();

export const bodyParts = (mesh: Object3D): readonly Part[] | undefined => owners.get(mesh);

export const bodyContact = (
  hit: Intersection,
): { meshRef: string; terminal: false; metalPadId?: string } | undefined => {
  if (hit.instanceId === undefined) {
    return undefined;
  }

  const part = owners.get(hit.object)?.[hit.instanceId];
  const pad = leads.get(hit.object)?.[hit.instanceId];
  const metal = pad ? { metalPadId: pad.id } : {};

  return part ? { meshRef: footprintKey(part), terminal: false, ...metal } : undefined;
};

const half = 0.5;
const segments = 3;
const bevel = 0.078;

const socketHousing = (width: number, height: number, depth: number) => {
  const wall = 0.4;
  const wide = width - wall * 2;
  const high = depth - wall * 2;

  const panels = [
    new RoundedBoxGeometry(wide, wall, high, segments, bevel).translate(0, (height - wall) / 2, 0),
  ];

  for (const side of [-1, 1]) {
    panels.push(
      new RoundedBoxGeometry(width, height, wall, segments, bevel).translate(
        0,
        0,
        (side * (depth - wall)) / 2,
      ),
    );

    panels.push(
      new RoundedBoxGeometry(wall, height, high, segments, bevel).translate(
        (side * (width - wall)) / 2,
        0,
        0,
      ),
    );
  }

  return mergeGeometries(panels);
};

const housing = (body: Body, depth: number) => {
  const horizontal = body.axis === 0;

  const geometry = horizontal
    ? socketHousing(body.height, body.width, depth)
    : socketHousing(body.width, body.height, depth);

  const verticalAngle = body.opening === -1 ? Math.PI : 0;
  const angle = horizontal ? ((body.opening ?? 1) * Math.PI) / 2 : verticalAngle;

  return geometry.rotateZ(angle);
};

const closed = (ring: NonNullable<Part['layout']>['fabrication'][number]) => {
  const first = ring.at(0);
  const last = ring.at(-1);
  const minimum = 4;

  return ring.length >= minimum && first?.x === last?.x && first?.y === last?.y;
};

const outlineShape = (part: Part, body: Body, depth: number) => {
  if (body.kind !== 'through' && body.kind !== 'neutral') {
    return null;
  }

  const lines = part.layout?.fabrication;

  if (lines?.length !== 1) {
    return null;
  }

  const ring = lines[0] ?? [];

  if (!closed(ring)) {
    return null;
  }

  const points = ring.map((p) => new Vector2(p.x - (body.offsetX ?? 0), body.offset - p.y));
  const shape = new Shape(points);

  return new ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
};

const button = (body: Body, depth: number) => {
  const { width, height, opening } = body;
  const base = new RoundedBoxGeometry(width, height, depth, segments, bevel);
  const radius = buttonRadius(body);
  const sides = 24;

  if (opening === undefined) {
    const cap = new CylinderGeometry(radius, radius, travel, sides).toNonIndexed();

    cap.rotateX(Math.PI / 2).translate(0, 0, (depth + travel) / 2);

    return mergeGeometries([base, cap]);
  }

  const alongX = body.axis === 0;

  const capWidth = alongX ? travel : radius * 2;
  const capHeight = alongX ? radius * 2 : travel;
  const x = alongX ? (opening * (width + travel)) / 2 : 0;
  const y = alongX ? 0 : (-opening * (height + travel)) / 2;

  const cap = new RoundedBoxGeometry(capWidth, capHeight, travel, segments, bevel).translate(
    x,
    y,
    0,
  );

  return mergeGeometries([base, cap]);
};

const caseShape = (body: Body, width: number, depth: number) => {
  if (body.kind === 'switch') {
    return button(body, depth);
  }

  if (body.kind === 'socket' && body.evidence !== 'opposing-rows') {
    return housing(body, depth);
  }

  if (body.kind === 'led') {
    const substrateFraction = 0.44;
    const lensFraction = 0.89;
    const base = depth * substrateFraction;

    const board = new RoundedBoxGeometry(width, body.height, base, segments, bevel).translate(
      0,
      0,
      (base - depth) / 2,
    );

    const lensWidth = body.axis === 1 ? width : width * lensFraction;
    const lensHeight = body.axis === 1 ? body.height * lensFraction : body.height;

    const lens = new RoundedBoxGeometry(
      lensWidth,
      lensHeight,
      depth - base,
      segments,
      bevel,
    ).translate(0, 0, base / 2);

    return mergeGeometries([board, lens]);
  }

  return new RoundedBoxGeometry(width, body.height, depth, segments, bevel);
};

const plainCase = (part: Part, body: Body, depth: number) => {
  const { width, height } = coreSize(body);

  return outlineShape(part, body, depth) ?? caseShape({ ...body, height }, width, depth);
};

const build = ({ body, first, mark, parts }: Batch, back: boolean, thickness: number) => {
  const { width, height } = coreSize(body);
  const depth = bodyDepth(body);

  const opened = openCase(body, depth);
  const formed = opened ? undefined : formedCase(first, body, depth);

  const geometry = opened ?? formed ?? plainCase(first, body, depth);

  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');

  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, position.getX(i) / width + half, position.getY(i) / height + half);
  }

  const map =
    formed || typeof document === 'undefined'
      ? null
      : new CanvasTexture(packagePrint(first, body, mark, back));

  if (map) {
    map.colorSpace = SRGBColorSpace;
  }

  const material = componentMaterial(geometry, first, map);
  const mesh = new InstancedMesh(geometry, material, parts.length);

  mesh.castShadow = true;
  mesh.receiveShadow = true;

  owners.set(mesh, parts);

  const z = body.evidence === 'straddle' ? -thickness / 2 : elevation(body) + depth / 2;
  const center = new Matrix4().makeTranslation(body.offsetX ?? 0, -body.offset, z);

  for (const [index, part] of parts.entries()) {
    const matrix = placement(part).multiply(center);

    mesh.setMatrixAt(index, matrix);
  }

  return mesh;
};

const batchKey = (part: Part, body: Body, mark: Mark | undefined, back: boolean) => {
  const ring =
    body.kind === 'through' || body.kind === 'neutral' || body.kind === 'contact'
      ? part.layout?.fabrication
      : undefined;

  const shape =
    body.kind === 'module' ? body : { ...body, solderIds: undefined, thermalId: undefined };

  const followsPads = body.kind === 'array' || body.evidence === 'socket-lip';

  const bands = followsPads
    ? part.pads.map((pad) => local(pad, part, radians(part.angle)))
    : undefined;

  return JSON.stringify([printKey(part, mark, back), shape, ring, bands, verticalLed(part)]);
};

export const components = (
  board: Board,
  back: boolean,
  tails: readonly Tail[] = [],
): InstancedMesh<BufferGeometry, MeshStandardMaterial>[] => {
  const groups = new Map<string, Batch>();

  const place = (part: Part, owner: Part) => {
    const body = packageBody(part);

    if (!body) {
      return;
    }

    const mark = resolvePlacement(board, part, back).marking;

    const key = batchKey(part, body, mark, back);
    let group = groups.get(key);

    if (!group) {
      group = { body, mark, first: part, parts: [] };
      groups.set(key, group);
    }

    group.parts.push(owner);
  };

  for (const part of board.parts) {
    if (part.models.length > 0) {
      continue;
    }

    const seat = seated(part);

    place(part, part);

    if (seat) {
      place(seat, part);
    }
  }

  const meshes = Array.from(groups.values(), (batch) => build(batch, back, board.thickness));

  const metal = [...headerMetal(board.parts, tails), ...edgeMetal(board.parts)];

  for (const { mesh, parts, pads } of metal) {
    owners.set(mesh, parts);
    leads.set(mesh, pads);
    meshes.push(mesh);
  }

  return meshes;
};
