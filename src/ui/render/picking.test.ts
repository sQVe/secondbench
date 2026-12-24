import { expect, it } from '@effect/vitest';
import type { Intersection } from 'three';
import {
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Raycaster,
  Vector3,
} from 'three';

import board from '../../../boards/gm702b/board.json';
import examples from '../../../boards/gm702b/examples.json';
import { sided } from './board/substrate.ts';
import { indexInstances, indexSlab } from './picking.ts';

const contact = (hit: Intersection) => ({
  object: hit.object.id,
  instance: hit.instanceId,
  triangle: hit.faceIndex,
  face: hit.face,
  point: hit.point,
  distance: hit.distance,
});

it('preserves all coincident faces and instance order while ignoring decorative meshes', () => {
  const group = new Group();
  const geometry = new PlaneGeometry(2, 2, 32, 32);
  const indices = geometry.index?.array.slice();
  const material = new MeshBasicMaterial();
  const first = new InstancedMesh(geometry, material, 3);
  const second = new InstancedMesh(geometry, material, 1);
  const decoration = new InstancedMesh(geometry, material, 1);

  first.setMatrixAt(1, new Matrix4().makeScale(1.5, 0.8, 1));
  first.setMatrixAt(2, new Matrix4().makeTranslation(3, 0, 0));
  decoration.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, 1));
  group.add(first, decoration, second);
  indexInstances(group, [first, second]);

  for (const back of [false, true]) {
    group.rotation.y = back ? Math.PI : 0;
    group.scale.z = back ? -1 : 1;
    group.updateMatrixWorld(true);

    for (const x of [0, 1, 3, 5]) {
      const u = back ? -x : x;
      const ray = new Raycaster(new Vector3(u, 0, 5), new Vector3(0, 0, -1));
      const direct = ray.intersectObjects([first, second]);
      const indexed = ray.intersectObject(group);

      expect(indexed.map(contact)).toEqual(direct.map(contact));
    }
  }

  expect(geometry.index?.array).toEqual(indices);
});

it('tracks both sets of slab triangles through mode changes, edge hits and holes', () => {
  const physical = sided(board, false);
  const diagram = sided(board, true);
  const materials = Array.from({ length: 3 }, () => new MeshBasicMaterial());
  const slab = new Mesh(physical, materials);

  for (const geometry of [physical, diagram, physical]) {
    slab.geometry = geometry;
    const direct = new Mesh(geometry, materials);
    indexSlab(slab);

    for (const { x, y } of [examples.ring, examples.bore, { x: 0.01, y: board.height / 2 }]) {
      const ray = new Raycaster(new Vector3(x, -y, 4), new Vector3(0, 0, -1));
      const expected = ray.intersectObject(direct).map((hit) => contact({ ...hit, object: slab }));

      const indexed = ray.intersectObject(slab).map(contact);

      expect(indexed).toEqual(expected);
    }
  }
});
