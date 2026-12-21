import {
  BufferGeometry,
  DataTexture,
  RedFormat,
  LinearFilter,
  LinearMipmapLinearFilter,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Vector3,
} from 'three';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';

import type { Board } from '../../core/board.ts';
import { estimatedJoints, leadFraction } from './geometry.ts';
import type { Joint } from './geometry.ts';
import profiles from './solderProfiles.json';
type Profile = typeof profiles.termination;
type Solder = InstancedMesh<BufferGeometry, MeshStandardMaterial>;

// Distance and across are fractions of the joint length and width. Estimated height is in mm.
const { section, termination, gullWing } = profiles;
const cornerPower = 6;
const dimensions = 3;
const edgeHeight = 0.002;
const corner = 0.16;
const toeRounding = 0.135;

const shoulder = 0.5;

const leadProfile = (kind: Joint['profile']): Profile => {
  if (kind === 'termination') {
    return termination;
  }

  if (kind === 'standard') {
    return gullWing;
  }

  const ratio = leadFraction.standard / leadFraction[kind];
  // Preserve the neck width, then flare to the same fraction of the copper pad.
  const widest = Math.max(...gullWing.map((row) => row.spread));

  return gullWing.map(({ distance, height, spread }) => {
    const coverage = (spread - 1) / (widest - 1);

    return { distance, height, spread: spread + coverage * (ratio - 1) * widest };
  });
};

const meniscus = (distance: number, across: number) => {
  const amplitude = 0.009;
  const ripples = 16;

  return amplitude * Math.sin(distance * ripples + across) * Math.cos(across * ripples - distance);
};

const sweep = (profile: Profile) => {
  const vertices: number[] = [];
  const coordinates: number[] = [];
  const triangles: number[] = [];
  const stride = section.length;
  const rounding = profile === termination ? corner : toeRounding;

  for (const [row, { distance, height, spread }] of profile.entries()) {
    for (const [column, { across, rise }] of section.entries()) {
      const round = rounding * distance ** cornerPower * (across * 2) ** cornerPower;

      const lateral = across * spread;
      const surface = meniscus(distance, across) * (1 - distance ** cornerPower);
      const z = edgeHeight + (height + surface - edgeHeight) * rise;

      vertices.push(distance - round, lateral, z);

      coordinates.push(distance, across + shoulder);

      if (row && column) {
        const index = row * stride + column;

        triangles.push(
          index - stride - 1,
          index - 1,
          index,
          index - stride - 1,
          index,
          index - stride,
        );
      }
    }
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute('position', new Float32BufferAttribute(vertices, dimensions));

  geometry.setAttribute('uv', new Float32BufferAttribute(coordinates, 2));

  geometry.setIndex(triangles);
  geometry.computeVertexNormals();

  return geometry;
};

const placement = (joint: Joint) => {
  const scale = new Vector3(joint.length, joint.width, 1);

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

export const solderMeshes = (board: Board): Solder[] => {
  const joints = board.parts.flatMap(estimatedJoints);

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

  const meshes: Solder[] = [];

  const batches = Map.groupBy(joints, (joint) => joint.profile);

  for (const kind of ['termination', 'standard', 'fine', 'socket'] as const) {
    const batch = batches.get(kind);

    if (!batch) {
      continue;
    }

    const geometry = sweep(leadProfile(kind));
    const mesh = new InstancedMesh(geometry, material, batch.length);

    for (const [index, joint] of batch.entries()) {
      mesh.setMatrixAt(index, placement(joint));
    }

    meshes.push(mesh);
  }

  return meshes;
};
