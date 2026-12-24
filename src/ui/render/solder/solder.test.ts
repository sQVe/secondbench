import { describe, expect, it } from '@effect/vitest';
import { Raycaster, Vector3 } from 'three';

import board from '../../../../boards/gm702b/board.json';
import { estimatedJoints, pick } from '../geometry.ts';
import { terminalMeshes, solderMeshes } from './solder.ts';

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
      const shoulder = Math.max(...centerline);
      const toe = centerline.at(-1);

      if (toe === undefined) {
        throw new Error('Missing joint centerline');
      }

      expect(shoulder).toBeGreaterThan(toe);
      expect(Math.min(...heights)).toBeGreaterThan(0);
    }
  });

  it('lands each instance on its own physical contact, including vertical and reversed parts', () => {
    const joints = board.parts
      .flatMap(estimatedJoints)
      .filter((joint) => joint.profile !== 'flush');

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

it('tapers the sides and toe of every fillet down to the pad', () => {
  for (const mesh of solderMeshes(board)) {
    const positions = mesh.geometry.getAttribute('position');
    const uv = mesh.geometry.getAttribute('uv');

    const indices = Array.from({ length: positions.count }, (_, index) => index);
    const rim = indices.filter((i) => uv.getY(i) === 0 || uv.getY(i) === 1 || uv.getX(i) === 1);
    expect(rim.length).toBeGreaterThan(0);
    expect(Math.max(...rim.map((i) => positions.getZ(i)))).toBeLessThan(0.005);
  }
});

it('keeps the rounded toes facing up across every joint profile', () => {
  for (const mesh of solderMeshes(board)) {
    const positions = mesh.geometry.getAttribute('position');
    const indices = mesh.geometry.getIndex();

    if (!indices) {
      throw new Error('Missing fillet triangles');
    }

    const vertex = (i: number) => new Vector3().fromBufferAttribute(positions, indices.getX(i));
    let minimum = Infinity;

    for (let i = 0; i < indices.count; i += 3) {
      const a = vertex(i);
      const b = vertex(i + 1).sub(a);
      const c = vertex(i + 2).sub(a);
      minimum = Math.min(minimum, b.cross(c).z);
    }

    expect(minimum).toBeGreaterThan(0);
  }
});

it('buries the lead foot in solder and wets the rest of the pad without covering the mask', () => {
  const flat = new Set(['termination', 'flush']);

  const parts = board.parts.filter(
    (part) => !flat.has(estimatedJoints(part)[0]?.profile ?? 'standard'),
  );

  const leads = terminalMeshes({ ...board, parts });
  const pools = solderMeshes(board);

  const pins = board.parts.flatMap(estimatedJoints).filter((joint) => !flat.has(joint.profile));

  expect(leads.reduce((count, mesh) => count + mesh.count, 0)).toBe(pins.length);

  for (const joint of pins) {
    const at = (distance: number) =>
      new Raycaster(
        new Vector3(
          joint.x + Math.cos(joint.angle) * distance,
          -joint.y - Math.sin(joint.angle) * distance,
          1,
        ),
        new Vector3(0, 0, -1),
      );

    const center = at(joint.contactLength);
    const metal = center.intersectObjects(leads)[0]?.point.z;
    const solder = center.intersectObjects(pools)[0]?.point.z;
    expect(metal).toBeDefined();
    expect(solder).toBeGreaterThan(metal ?? Infinity);
    const reach = joint.length - joint.contactLength;
    const toe = at(joint.contactLength + reach * 0.95);
    expect(toe.intersectObjects(leads)).toHaveLength(0);
    expect(toe.intersectObjects(pools).length).toBeGreaterThan(0);
    const beyond = at(joint.contactLength + reach * 1.03);
    expect(beyond.intersectObjects(pools)).toHaveLength(0);
  }
});

it('seats each passive end cap in a separate solder pool that falls towards the pad edge', () => {
  const parts = board.parts.filter((part) => estimatedJoints(part)[0]?.profile === 'termination');
  const passives = { ...board, parts };
  const caps = terminalMeshes(passives);
  const pools = solderMeshes(passives);
  const joints = parts.flatMap(estimatedJoints);
  expect(joints.length).toBeGreaterThan(0);
  expect(caps.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(joints.length);

  for (const joint of joints) {
    const at = (d: number) =>
      new Raycaster(
        new Vector3(joint.x + Math.cos(joint.angle) * d, -joint.y - Math.sin(joint.angle) * d, 1),
        new Vector3(0, 0, -1),
      );

    const seam = at(-0.015).intersectObjects(caps)[0]?.point;

    if (!seam) {
      throw new Error('Missing end cap seam');
    }

    expect(pick(board, { x: seam.x, y: -seam.y })?.pad?.id).toBe(joint.pad.id);
    const contact = at(joint.contactLength * 0.9);
    const cap = contact.intersectObjects(caps)[0]?.point.z;
    const wet = contact.intersectObjects(pools)[0]?.point.z;
    expect(cap).toBeGreaterThan(wet ?? Infinity);
    expect(wet).toBeGreaterThan(0.1);
    const toe = at(joint.length * 0.9);
    expect(toe.intersectObjects(caps)).toHaveLength(0);
    expect(toe.intersectObjects(pools)[0]?.point.z).toBeLessThan(wet ?? 0);
    const mask = at(joint.length * 1.03);
    expect(mask.intersectObjects(pools)).toHaveLength(0);
  }
});
