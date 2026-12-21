import {
  BufferGeometry,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Vector3,
} from 'three';

import { board, estimatedJoints } from './geometry.ts';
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

const sweep = (profile: Profile) => {
  const vertices: number[] = [];
  const triangles: number[] = [];
  const stride = section.length;

  for (const [row, { distance, height }] of profile.entries()) {
    for (const [column, { across, rise }] of section.entries()) {
      const round = corner * distance ** cornerPower * (across * 2) ** cornerPower;

      vertices.push(distance - round, across, edgeHeight + (height - edgeHeight) * rise);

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
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();

  return geometry;
};

const placement = (joint: Joint) => {
  const horizontal = joint.direction < 0 ? Math.PI : 0;
  const angle = joint.vertical ? (-joint.direction * Math.PI) / 2 : horizontal;
  const scale = new Vector3(joint.length, joint.width, 1);

  return new Matrix4().makeRotationZ(angle).scale(scale).setPosition(joint.x, -joint.y, 0);
};

const batch = (profile: Profile, joints: Joint[]) => {
  const material = new MeshStandardMaterial({ color: '#e4e6e3', metalness: 0.86, roughness: 0.4 });
  const mesh = new InstancedMesh(sweep(profile), material, joints.length);

  for (const [index, joint] of joints.entries()) {
    mesh.setMatrixAt(index, placement(joint));
  }

  return mesh;
};

export const solderMeshes = (): Solder[] => {
  const joints = board.parts.flatMap(estimatedJoints);

  return [
    batch(
      termination,
      joints.filter((joint) => joint.passive),
    ),
    batch(
      gullWing,
      joints.filter((joint) => !joint.passive),
    ),
  ];
};
