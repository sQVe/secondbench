import type { BufferGeometry, Intersection, Object3D } from 'three';
import {
  DataTexture,
  RedFormat,
  LinearFilter,
  LinearMipmapLinearFilter,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Vector3,
} from 'three';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';

import { exposedRings, surfacePads } from '../../../core/board.ts';
import type { Board } from '../../../core/board.ts';
import { coating } from '../board/coating.ts';
import { estimatedJoints } from '../geometry.ts';
import type { Joint } from '../geometry.ts';
import { solidLand } from '../lands.ts';
import { packageBody } from '../parts/packages.ts';
import type { StepMesh } from '../parts/step.ts';
import { contactJoints } from './contacts.ts';
import type { WetJoint } from './contacts.ts';
import type { DetailLevel, metalDetail } from './detail.ts';
import { flushPlate } from './flush.ts';
import { fillet, land, pin, endCap, plating, overview } from './wetting.ts';
type Solder = InstancedMesh<BufferGeometry, MeshStandardMaterial>;

const owners = new WeakMap<Object3D, { batch: readonly WetJoint[]; lead: boolean }>();

export const solderContact = (
  hit: Intersection,
):
  | { meshRef: string; terminal: true; estimatedPadId: string; leadPadId?: string }
  | { leadPadId: string }
  | undefined => {
  const owner = owners.get(hit.object);
  const joint = hit.instanceId === undefined ? undefined : owner?.batch[hit.instanceId];

  if (!owner || !joint) {
    return undefined;
  }

  if (joint.padOwner !== undefined) {
    const lead = joint.profile === 'flush' ? { leadPadId: joint.pad.id } : {};

    return { meshRef: joint.padOwner, terminal: true, estimatedPadId: joint.pad.id, ...lead };
  }

  return owner.lead && joint.pad.exposed ? { leadPadId: joint.pad.id } : undefined;
};

// These have a shape of their own size, not a unit shape that fits every joint.
const unscaled = ({ profile }: Joint) => profile === 'termination' || profile === 'flush';

const placement = (joint: WetJoint, cap: boolean) => {
  const adjustable = !unscaled(joint) && !joint.foot && joint.depth > 0;
  const standardHeight = 0.5;
  const z = adjustable ? Math.min(1, joint.depth / standardHeight) : 1;
  const scale = cap ? new Vector3(1, 1, 1) : new Vector3(joint.length, joint.width, z);

  return new Matrix4().makeRotationZ(-joint.angle).scale(scale).setPosition(joint.x, -joint.y, 0);
};

const solderTexture = () => {
  const width = 128;
  const height = 64;
  const noise = new ImprovedNoise();
  const rippleSize = 12;
  const grainSize = 3;
  const grainAmount = 0.25;
  const midtone = 128;
  const pixels = new Uint8ClampedArray(width * height);

  for (let index = 0; index < pixels.length; index++) {
    const x = index % width;
    const y = Math.floor(index / width);
    const ripple = noise.noise(x / rippleSize, y / rippleSize, 0);
    const grain = noise.noise(x / grainSize, y / grainSize, 1);

    pixels[index] = midtone * (1 + ripple + grainAmount * grain);
  }

  const texture = new DataTexture(new Uint8Array(pixels.buffer), width, height, RedFormat);

  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;

  return texture;
};

const batches = (
  joints: WetJoint[],
  material: MeshStandardMaterial,
  surface: 'lead' | 'solder',
  detail?: ReturnType<typeof metalDetail>,
) => {
  const groups = Map.groupBy(joints, (joint) => {
    if (joint.profile === 'flush') {
      return JSON.stringify([joint.profile, joint.depth, joint.width]);
    }

    if (joint.profile !== 'termination') {
      return JSON.stringify([land(joint), joint.foot]);
    }

    const dimensions = [joint.depth, joint.contactLength, joint.width];

    const key = surface === 'lead' ? dimensions : [dimensions, joint.length, land(joint)];

    return JSON.stringify(key);
  });

  const meshes: Solder[] = [];

  for (const batch of groups.values()) {
    const first = batch[0];

    if (!first) {
      continue;
    }

    const points = first.profile === 'flush' ? [] : land(first);

    const terminal = (level: DetailLevel) => {
      if (first.profile === 'flush') {
        return flushPlate(first);
      }

      return first.profile === 'termination' ? endCap(first, level) : pin(points, level);
    };

    const geometry = surface === 'lead' ? terminal('full') : fillet(points, first);
    const mesh = new InstancedMesh(geometry, material, batch.length);

    const lead = surface === 'lead';

    if (lead || batch.some((joint) => joint.padOwner !== undefined)) {
      owners.set(mesh, { batch, lead });
    }

    for (const [index, joint] of batch.entries()) {
      mesh.setMatrixAt(index, placement(joint, surface === 'lead' && unscaled(first)));
    }

    detail?.add(mesh, 'full', (source) =>
      surface === 'lead' ? terminal('overview') : overview(source, 'joint'),
    );

    meshes.push(mesh);
  }

  return meshes;
};

export const terminalMeshes = (board: Board, detail?: ReturnType<typeof metalDetail>): Solder[] => {
  const joints = board.parts.flatMap((part) =>
    part.fit?.kind === 'array' ? [] : estimatedJoints(part),
  );

  if (joints.length === 0) {
    return [];
  }

  const material = new MeshStandardMaterial({ color: '#adb0ad', roughness: 0.47, metalness: 0.76 });

  return batches(joints, material, 'lead', detail);
};

export const solderJoints = (board: Board, models: readonly StepMesh[]): WetJoint[] => {
  const contacts = contactJoints(models);

  const fallback = board.parts
    .filter((part) => !part.estimatedTerminals)
    .flatMap(estimatedJoints)
    .filter((joint) => !contacts.has(joint.pad.id));

  return [...fallback, ...contacts.values()];
};

export const solderMeshes = (
  board: Board,
  models: readonly StepMesh[] = [],
  planned = solderJoints(board, models),
  detail?: ReturnType<typeof metalDetail>,
): Solder[] => {
  // The land of a flush contact holds a pool of solder instead of a fillet around a lead.
  const joints = planned.filter((joint) => joint.profile !== 'flush');

  if (joints.length === 0) {
    return [];
  }

  const material = new MeshStandardMaterial({
    color: '#cdd0cd',
    metalness: 0.82,
    roughness: 0.45,
    bumpMap: solderTexture(),
    bumpScale: 0.85,
  });

  return batches(joints, material, 'solder', detail);
};

// Bare lands have a thin reflective finish and no lead or solder profile.
export const bareLands = (board: Board, detail?: ReturnType<typeof metalDetail>): Solder[] => {
  const pads = board.parts
    .filter(
      (part) => part.models.length === 0 && part.estimatedTail === undefined && !packageBody(part),
    )
    .flatMap((part) => surfacePads(part).filter(solidLand));

  if (pads.length === 0) {
    return [];
  }

  const color = coating(board).gold ? '#e4bc6d' : '#e4e6df';

  const metal = new MeshStandardMaterial({
    color,
    metalness: 0.87,
    roughness: 0.29,
    bumpMap: solderTexture(),
    bumpScale: 0.32,
  });

  const precision = 5;

  const outline = (pad: (typeof pads)[number]) =>
    exposedRings(pad)
      .flat()
      .map((p) => ({
        x: Number((p.x - pad.x).toFixed(precision)),
        y: Number((pad.y - p.y).toFixed(precision)),
      }));

  const groups = Map.groupBy(pads, (pad) => JSON.stringify(outline(pad)));
  const result: Solder[] = [];

  for (const batch of groups.values()) {
    const first = batch[0];

    if (!first) {
      continue;
    }

    const mesh = new InstancedMesh(plating(outline(first)), metal, batch.length);

    mesh.receiveShadow = true;

    for (const [i, pad] of batch.entries()) {
      mesh.setMatrixAt(i, new Matrix4().makeTranslation(pad.x, -pad.y, 0));
    }

    detail?.add(mesh, 'full', (source) => overview(source, 'land'));
    result.push(mesh);
  }

  return result;
};
