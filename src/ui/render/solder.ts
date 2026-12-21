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
import { estimatedJoints } from './geometry.ts';
import type { Joint } from './geometry.ts';
import profiles from './solderProfiles.json';
type Profile = typeof profiles.termination;
type Solder = InstancedMesh<BufferGeometry, MeshStandardMaterial>;

// Distance and across are fractions of the joint length and width. Estimated height is in mm.
const { section, termination, gullWing } = profiles;
const cornerPower = 6;
const dimensions = 3;
const edgeHeight = 0.024;
const corner = 0.16;
const toeRounding = 0.065;

// The stamped lead keeps its width as the solder wets the surrounding pad.
const shoulder = 0.5;
const seam = 0.4;

const contour = (across: number, spread: number) => {
  const fraction = Math.max(0, Math.abs(across) - seam) / (shoulder - seam);

  return across + Math.sign(across) * shoulder * (spread - 1) * fraction;
};

const meniscus = (distance: number, across: number) => {
  const amplitude = 0.009;
  const ripples = 16;

  return amplitude * Math.sin(distance * ripples + across) * Math.cos(across * ripples - distance);
};

const sweep = (profile: Profile, stamped: boolean) => {
  const vertices: number[] = [];
  const coordinates: number[] = [];
  const triangles: number[] = [];
  const crossSection = stamped ? profiles.stampedSection : section;
  const stride = crossSection.length;
  const rounding = profile === termination ? corner : toeRounding;

  for (const [row, { distance, height, spread }] of profile.entries()) {
    for (const [column, { across, rise }] of crossSection.entries()) {
      const round = rounding * distance ** cornerPower * (across * 2) ** cornerPower;

      const lateral = stamped ? contour(across, spread) : across * spread;
      const surface = profile === gullWing ? meniscus(distance, across) : 0;
      const z = edgeHeight + (height + surface - edgeHeight) * rise;

      vertices.push(distance - round, lateral, z);

      if (profile === gullWing) {
        coordinates.push(distance, across + shoulder);
      }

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

  if (coordinates.length > 0) {
    geometry.setAttribute('uv', new Float32BufferAttribute(coordinates, 2));
  }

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

const batch = (profile: Profile, joints: Joint[]) => {
  const finish = { color: '#cdd0cd', metalness: 0.82, roughness: 0.56 };

  const stamped = profile === profiles.fine || profile === profiles.socket;
  const metal = stamped ? { color: '#b0b3b0', metalness: 0.88, roughness: 0.37 } : finish;
  const material = new MeshStandardMaterial(metal);

  if (profile === gullWing) {
    material.bumpMap = solderTexture();
    material.bumpScale = 0.85;
    material.roughness = 0.45;
  }

  const mesh = new InstancedMesh(sweep(profile, stamped), material, joints.length);

  for (const [index, joint] of joints.entries()) {
    mesh.setMatrixAt(index, placement(joint));
  }

  return mesh;
};

export const solderMeshes = (board: Board): Solder[] => {
  const joints = board.parts.flatMap(estimatedJoints);

  const leads = joints.filter((joint) => joint.profile === 'standard');
  const ends = joints.filter((joint) => joint.profile === 'termination');
  const meshes: Solder[] = [];

  if (ends.length > 0) {
    meshes.push(batch(termination, ends));
  }

  if (leads.length > 0) {
    meshes.push(batch(gullWing, leads));
  }

  for (const name of ['fine', 'socket'] as const) {
    const pins = joints.filter((joint) => joint.profile === name);

    if (pins.length > 0) {
      meshes.push(batch(profiles[name], pins));
    }
  }

  return meshes;
};
