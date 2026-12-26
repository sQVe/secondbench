import { expect, it } from '@effect/vitest';
import {
  Box3,
  BufferGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  Raycaster,
  Vector3,
} from 'three';

import board from '../../../../boards/gm702b/board.json';
import { populate } from '../surface.ts';
import { metalDetail } from './detail.ts';

it('chooses the largest placement, reuses both levels and releases them without changing the view', () => {
  const full = new PlaneGeometry(1, 1, 40, 24);
  const mesh = new InstancedMesh(full, new MeshBasicMaterial(), 2);
  const detail = metalDetail();
  let releases = 0;

  const released = () => {
    releases++;
  };

  full.addEventListener('dispose', released);
  mesh.setMatrixAt(1, new Matrix4().makeScale(3, 1, 1));

  detail.add(mesh, 'full', () => {
    const simple = new PlaneGeometry();

    simple.addEventListener('dispose', released);

    return simple;
  });

  detail.show(5);
  const small = mesh.geometry;
  expect(small).not.toBe(full);
  detail.show(20);
  expect(mesh.geometry).toBe(full);
  detail.show(5);
  expect(mesh.geometry).toBe(small);
  detail.dispose();
  expect(mesh.geometry).toBe(small);
  expect(releases).toBe(2);
  detail.show(20);
  expect(mesh.geometry).toBe(full);
});

it('keeps the original hit triangle and height while switching the visible solder grid', () => {
  const front = populate(board, false, []);
  const joint = front.joints.find((candidate) => candidate.profile === 'termination');

  if (!joint) {
    throw new Error('Missing soldered passive');
  }

  const distance = joint.length * 0.9;
  const x = joint.x + Math.cos(joint.angle) * distance;
  const y = joint.y + Math.sin(joint.angle) * distance;
  const ray = new Raycaster(new Vector3(x, -y, 2), new Vector3(0, 0, -1));
  const hit = ray.intersectObject(front.group)[0];

  if (!hit) {
    throw new Error('Missing solder contact');
  }

  const mesh = hit.object;

  if (!('geometry' in mesh) || !(mesh.geometry instanceof BufferGeometry)) {
    throw new TypeError('Expected solder geometry');
  }

  const original = mesh.geometry;

  front.showDetail(5);
  expect(mesh.geometry.index?.count).toBeLessThan(original.index?.count ?? 0);
  const small = ray.intersectObject(front.group)[0];
  expect(small?.point).toEqual(hit.point);
  expect(small?.object).toBe(mesh);
  expect(small?.instanceId).toBe(hit.instanceId);
  expect(small?.faceIndex).toBe(hit.faceIndex);
  const tip = new Box3().expandByPoint(hit.point).expandByScalar(0.1);
  front.showDetail(5, [tip]);
  expect(mesh.geometry).toBe(original);
  front.showDetail(5);
  expect(mesh.geometry).not.toBe(original);
  front.showDetail(120);
  expect(mesh.geometry).toBe(original);
  front.dispose();
});
