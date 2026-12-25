import { InstancedMesh, Matrix4, MeshStandardMaterial, Path, Vector2 } from 'three';
import type { BufferGeometry } from 'three';

import { exposedRings } from '../../../core/board.ts';
import type { Board, Pad, Part } from '../../../core/board.ts';
import { estimatedJoints } from '../geometry.ts';
import type { Joint } from '../geometry.ts';
import { distance, hasRim, regions, solidLand } from '../lands.ts';
import { pinSections, tailSection } from '../parts/headers.ts';
import { grounded, packageBody, shielded } from '../parts/packages.ts';
import type { DetailLevel, metalDetail } from './detail.ts';
import type { Tail } from './tails.ts';
import { tessellate } from './tessellation.ts';
import { insetLand } from './toes.ts';

interface Deposit {
  pad: Pad;
  profile: 'tab' | 'edge' | 'barrel' | 'island';
  post?: Vector2[];
}

const edgeCases = new Set([
  'bottom-lands',
  'surface-can',
  'four-lands',
  'socket-lip',
  'shrouded-grid',
  'vertical-grid',
  'recessed-sides',
  'case-frame',
  'diode-frame',
  'power-tab',
]);

const platedHole = (part: Part, pad: Pad) => {
  const shared =
    part.fit?.kind === 'chip' && part.pads.some((p) => p.drill > 0 && p.number === pad.number);

  return part.fit?.thermalId === pad.id || shared;
};

const edgeDeposit = (part: Part, pad: Pad, body: NonNullable<ReturnType<typeof packageBody>>) =>
  edgeCases.has(body.evidence ?? '') || insetLand(part, pad);

const surfaceProfile = (part: Part, pad: Pad, matched: boolean): Deposit['profile'] | undefined => {
  const body = packageBody(part);

  if (!body) {
    return undefined;
  }

  const flat = ['leadless', 'sensor', 'crystal', 'array'].includes(body.kind);

  if (flat || edgeDeposit(part, pad, body) || platedHole(part, pad)) {
    return 'edge';
  }

  const anchored = body.evidence === 'anchored-row' || shielded(body);

  if (body.kind === 'socket' && anchored) {
    return 'tab';
  }

  const shaped = matched || body.core > 0;

  if (shaped && !solidLand(pad)) {
    return 'island';
  }

  return undefined;
};

const drilledPackage = (part: Part) => {
  const body = packageBody(part);

  if (!body) {
    return false;
  }

  if (body.kind === 'switch' && (body.evidence ?? '').startsWith('drilled-')) {
    return true;
  }

  return (
    ['through', 'header'].includes(body.kind) ||
    ['top-entry', 'side-entry', 'bent-rows', 'vertical-grid', 'raised-board'].includes(
      body.evidence ?? '',
    ) ||
    shielded(body)
  );
};

const supported = (part: Part, pad: Pad): Deposit['profile'] | undefined => {
  if (!part.mounted || !pad.number || exposedRings(pad).length === 0) {
    return undefined;
  }

  const matched = part.estimatedTerminals?.some((t) => t.padId === pad.id) === true;

  const selected = packageBody(part)?.solderIds;

  if (selected) {
    return selected.includes(pad.id) ? 'edge' : undefined;
  }

  if (pad.drill > 0) {
    const populated = matched || drilledPackage(part);

    return populated && hasRim(pad) ? 'barrel' : undefined;
  }

  return surfaceProfile(part, pad, matched);
};

export const deposits = (board: Board, joints: readonly Joint[]): Deposit[] => {
  const used = new Set(joints.map((j) => j.pad.id));
  const result: Deposit[] = [];

  for (const part of board.parts.map(grounded)) {
    const partial = part.estimatedTerminals ? estimatedJoints(part) : [];
    const remaining = new Set(partial.map((joint) => joint.pad.id));
    const posts = part.pads.some((p) => p.drill > 0) ? pinSections(part, board.parts) : undefined;

    for (const pad of part.pads) {
      if (used.has(pad.id)) {
        continue;
      }

      const profile = remaining.has(pad.id) ? 'edge' : supported(part, pad);

      if (profile) {
        const post = profile === 'barrel' ? posts?.get(pad) : undefined;

        const deposit = post ? { pad, profile, post } : { pad, profile };

        result.push(deposit);
      }
    }
  }

  return result;
};

/** Solder fills a hole around the lead that comes out of it. */
export const tailDeposits = (tails: readonly Tail[]): Deposit[] =>
  tails.map((tail) => ({ pad: tail.pad, profile: 'barrel', post: tailSection(tail) }));

/** A flush contact stands in a pool of solder that covers its land. */
export const flushDeposits = (joints: readonly Joint[]): Deposit[] =>
  joints.flatMap(({ pad, profile }) => (profile === 'flush' ? [{ pad, profile: 'edge' }] : []));

const precision = 5;

const contours = ({ pad, post }: Deposit) => {
  const local = (p: { x: number; y: number }) =>
    new Vector2(Number((p.x - pad.x).toFixed(precision)), Number((pad.y - p.y).toFixed(precision)));

  const rings = exposedRings(pad).map((r) => r.map(local));

  if (post) {
    rings.push(post);
  } else if (pad.slot) {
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

const resolution = {
  full: { pitch: 0.07, passes: 10 },
  overview: { pitch: 0.18, passes: 4 },
};

const overviewSteps = 8;

const depositGeometry = (deposit: Deposit, level: DetailLevel) => {
  const rings = contours(deposit);
  const shape = regions(rings);
  const span = Math.max(deposit.pad.width, deposit.pad.height);
  const { pitch, passes } = resolution[level];
  const spacing = level === 'overview' ? Math.max(pitch, span / overviewSteps) : pitch;

  const geometry = tessellate(shape, spacing, passes);

  const vertices = geometry.getAttribute('position');
  const film = 0.002;
  const toe = 0.2;
  const bore = rings.at(-1);

  const rise = (point: Vector2) => {
    if (deposit.post && bore && rings[0]) {
      const wet = distance(point, rings[0]);
      const inner = distance(point, bore);

      return (wet / (wet + inner)) ** 2;
    }

    if (deposit.profile === 'barrel' && bore) {
      return Math.exp(-distance(point, bore) / toe);
    }

    const edge = Math.min(...rings.map((r) => distance(point, r)));
    const u = Math.min(1, edge / toe);

    return u * (2 - u);
  };

  const point = new Vector2();

  for (let i = 0; i < vertices.count; i++) {
    point.set(vertices.getX(i), vertices.getY(i));
    vertices.setZ(i, film + crown[deposit.profile] * rise(point));
  }

  geometry.computeVertexNormals();

  return geometry;
};

export const depositMeshes = (
  items: Deposit[],
  detail?: ReturnType<typeof metalDetail>,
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

    const level = detail ? 'overview' : 'full';
    const mesh = new InstancedMesh(depositGeometry(first, level), material, group.length);

    // Decorative solder cannot make a covered or inferred terminal probeable.
    mesh.raycast = () => undefined;

    for (const [i, { pad }] of group.entries()) {
      mesh.setMatrixAt(i, new Matrix4().makeTranslation(pad.x, -pad.y, 0));
    }

    detail?.add(mesh, 'overview', () => depositGeometry(first, 'full'));
    result.push(mesh);
  }

  return result;
};
