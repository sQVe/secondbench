import {
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Path,
  Shape,
  ShapeGeometry,
  Vector2,
} from 'three';
import type { BufferGeometry } from 'three';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Board, Pad, Part } from '../../core/board.ts';
import { estimatedJoints, solidLand } from './geometry.ts';
import type { Joint } from './geometry.ts';
import { packageBody } from './packages.ts';

interface Deposit {
  pad: Pad;
  profile: 'tab' | 'edge' | 'barrel' | 'island';
}

const surfaceProfile = (part: Part, pad: Pad, matched: boolean): Deposit['profile'] | undefined => {
  const body = packageBody(part);

  if (!body) {
    return undefined;
  }

  if (['leadless', 'sensor'].includes(body.kind)) {
    return 'edge';
  }

  if (body.kind === 'socket' && part.fit?.evidence === 'anchored-row') {
    return 'tab';
  }

  const shaped = matched || body.core > 0;

  if (shaped && !solidLand(pad)) {
    return 'island';
  }

  return undefined;
};

const supported = (part: Part, pad: Pad): Deposit['profile'] | undefined => {
  if (!part.mounted || !pad.number || pad.outline.length === 0) {
    return undefined;
  }

  const matched = part.estimatedTerminals?.some((t) => t.padId === pad.id) === true;

  if (pad.drill > 0) {
    return packageBody(part)?.kind === 'through' || matched ? 'barrel' : undefined;
  }

  return surfaceProfile(part, pad, matched);
};

export const deposits = (board: Board, joints: readonly Joint[]): Deposit[] => {
  const used = new Set(joints.map((j) => j.pad.id));
  const result: Deposit[] = [];

  for (const part of board.parts) {
    const partial = part.estimatedTerminals ? estimatedJoints(part) : [];
    const remaining = new Set(partial.map((joint) => joint.pad.id));

    for (const pad of part.pads) {
      if (used.has(pad.id)) {
        continue;
      }

      const profile = remaining.has(pad.id) ? 'edge' : supported(part, pad);

      if (profile) {
        result.push({ pad, profile });
      }
    }
  }

  return result;
};

const distance = (point: Vector2, ring: Vector2[]) => {
  let closest = Infinity;
  let a = ring.at(-1);

  if (!a) {
    return closest;
  }

  for (const b of ring) {
    const edge = b.clone().sub(a);
    const projection = point.clone().sub(a).dot(edge) / (edge.lengthSq() || 1);
    const foot = a.clone().addScaledVector(edge, Math.min(1, Math.max(0, projection)));

    closest = Math.min(closest, foot.distanceTo(point));
    a = b;
  }

  return closest;
};

const precision = 5;

const contours = ({ pad }: Deposit) => {
  const local = (p: { x: number; y: number }) =>
    new Vector2(Number((p.x - pad.x).toFixed(precision)), Number((pad.y - p.y).toFixed(precision)));

  const rings = pad.outline.map((r) => r.map(local));

  if (pad.slot) {
    rings.push(pad.slot.map(local));
  } else if (pad.drill > 0) {
    const segments = 32;
    const radius = pad.drill / 2;
    const hole = new Path();

    hole.absarc(0, 0, radius, 0, Math.PI * 2, false);
    rings.push(hole.getPoints(segments));
  }

  return rings;
};

const crown = { tab: 0.19, edge: 0.083, island: 0.09, barrel: 0.26 };

const depositGeometry = (deposit: Deposit) => {
  const rings = contours(deposit);
  const shape = new Shape(rings[0]);

  shape.holes = rings.slice(1).map((r) => new Path(r));
  const pitch = 0.07;
  const passes = 10;

  const geometry = mergeVertices(
    new TessellateModifier(pitch, passes).modify(new ShapeGeometry(shape)),
  );

  const vertices = geometry.getAttribute('position');
  const film = 0.002;
  const toe = 0.2;
  const bore = rings.at(-1);

  for (let i = 0; i < vertices.count; i++) {
    const p = new Vector2(vertices.getX(i), vertices.getY(i));
    const edge = Math.min(...rings.map((r) => distance(p, r)));
    const u = Math.min(1, edge / toe);

    const rise =
      deposit.profile === 'barrel' && bore ? Math.exp(-distance(p, bore) / toe) : u * (2 - u);

    vertices.setZ(i, film + crown[deposit.profile] * rise);
  }

  geometry.computeVertexNormals();

  return geometry;
};

export const depositMeshes = (
  items: Deposit[],
): InstancedMesh<BufferGeometry, MeshStandardMaterial>[] => {
  if (items.length === 0) {
    return [];
  }

  const material = new MeshStandardMaterial({ color: '#cdd0cd', metalness: 0.82, roughness: 0.42 });
  const groups = Map.groupBy(items, (item) => JSON.stringify([item.profile, contours(item)]));
  const result: InstancedMesh<BufferGeometry, MeshStandardMaterial>[] = [];

  for (const group of groups.values()) {
    const first = group[0];

    if (!first) {
      continue;
    }

    const mesh = new InstancedMesh(depositGeometry(first), material, group.length);

    // Decorative solder cannot make a covered or inferred terminal probeable.
    mesh.raycast = () => undefined;

    for (const [i, { pad }] of group.entries()) {
      mesh.setMatrixAt(i, new Matrix4().makeTranslation(pad.x, -pad.y, 0));
    }

    result.push(mesh);
  }

  return result;
};
