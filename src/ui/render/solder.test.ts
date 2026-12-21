import { describe, expect, it } from '@effect/vitest';
import { Vector3 } from 'three';

import board from '../../../boards/gm702b/front.json';
import { estimatedJoints, pick } from './geometry.ts';
import { solderMeshes } from './solder.ts';

describe('Solder geometry', () => {
  it('shares the textured solder finish across leads and passive ends', () => {
    const meshes = solderMeshes(board);
    const [first] = meshes;

    if (!first) {
      throw new Error('Missing solder');
    }

    expect(first.material.bumpMap).not.toBeNull();

    for (const mesh of meshes) {
      expect(mesh.material).toBe(first.material);

      expect(mesh.geometry.getAttribute('uv').count).toBe(
        mesh.geometry.getAttribute('position').count,
      );
    }
  });

  it('covers the standard lead with a single fillet that widens just outside the housing', () => {
    const parts = board.parts.filter((part) => part.package.includes('SOT23'));
    const pins = parts.flatMap(estimatedJoints);
    const meshes = solderMeshes({ ...board, parts });
    expect(meshes).toHaveLength(1);
    const [mesh] = meshes;

    if (!mesh) {
      throw new Error('Missing standard joints');
    }

    expect(mesh.count).toBe(pins.length);
    const positions = mesh.geometry.getAttribute('position');
    const indices = Array.from({ length: positions.count }, (_, index) => index);
    const early = indices.filter((index) => positions.getX(index) < 0.2);
    const span = early.map((index) => positions.getY(index));
    expect(Math.max(...span) - Math.min(...span)).toBeGreaterThan(1.3);
  });

  it('uses one continuous metal surface per fine-pitch or connector pin', () => {
    const parts = board.parts.filter(
      (part) => part.package.includes('TSSOP') || part.package.includes('JST_'),
    );

    const pins = parts.flatMap(estimatedJoints);

    const instances = solderMeshes({ ...board, parts }).reduce(
      (total, mesh) => total + mesh.count,
      0,
    );

    expect(pins.length).toBeGreaterThan(0);
    expect(instances).toBe(pins.length);
  });

  it('raises the shoulders above the toes and keeps both above the board', () => {
    for (const mesh of solderMeshes(board)) {
      const positions = mesh.geometry.getAttribute('position');
      const heights = Array.from({ length: positions.count }, (_, index) => positions.getZ(index));
      const centerline = heights.filter((_, index) => positions.getY(index) === 0);
      const shoulder = centerline.at(0);
      const toe = centerline.at(-1);

      if (shoulder === undefined || toe === undefined) {
        throw new Error('Missing joint centerline');
      }

      expect(shoulder).toBeGreaterThan(toe);
      expect(Math.min(...heights)).toBeGreaterThan(0);
    }
  });

  it('lands each instance on its own physical contact, including vertical and reversed parts', () => {
    const joints = board.parts.flatMap(estimatedJoints);
    const pads = new Set<string>();

    for (const mesh of solderMeshes(board)) {
      for (let index = 0; index < mesh.count; index++) {
        const matrix = mesh.matrix.clone();
        mesh.getMatrixAt(index, matrix);
        const point = new Vector3(0.25, 0, 0).applyMatrix4(matrix);
        const hit = pick(board, { x: point.x, y: -point.y });

        if (hit?.pad) {
          pads.add(hit.pad.id);
        }
      }
    }

    expect(pads).toEqual(new Set(joints.map((joint) => joint.pad.id)));
  });
});
