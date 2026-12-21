import { expect, it } from '@effect/vitest';
import { Raycaster, Vector3 } from 'three';

import legacy from '../../../boards/bme280/board.json';
import breakout from '../../../boards/bmv080/board.json';
import gas from '../../../boards/gm702b/board.json';
import { boardFace } from '../../core/board.ts';
import { pick } from './geometry.ts';
import { stepContact, stepMeshes } from './step.ts';

it('keeps the original pads accessible only on exposed connector terminals', () => {
  for (const [back, reference, y, housing, pin, number] of [
    [true, 'J1', 7.85, 4.63, 5.08, '1'],
    [true, 'J1', 7.85, 4.63, 4.78, '1'],
    [false, 'U1', 2.31, 2.44, 2.34, '2'],
  ] as const) {
    const face = boardFace(breakout, back);
    const meshes = stepMeshes(face, back);

    const probe = (x: number) => {
      const ray = new Raycaster(new Vector3(x, -y, 5), new Vector3(0, 0, -1));
      const hit = ray.intersectObjects(meshes)[0];

      if (!hit) {
        throw new Error('Missing connector');
      }

      const owner = stepContact(hit, hit.point.z);

      expect(owner?.meshRef).toBe(reference);

      return pick(face, { x, y, ...owner });
    };

    expect(probe(housing)?.pad).toBeNull();
    expect(probe(pin)?.pad?.number).toBe(number);
  }
});

it('shares repeated STEP geometry, drops coincident artwork and allows unmapped boards', () => {
  const sockets = stepMeshes({ ...gas, markings: [] }, false).find((mesh) =>
    mesh.name.includes('Qwiic'),
  );

  expect(sockets?.count).toBe(2);
  const front = stepMeshes(breakout, false);

  expect(front.find((mesh) => mesh.name.includes('FPC'))?.count).toBe(1);
  expect(front.find((mesh) => mesh.name.includes('BMV080'))?.count).toBe(1);
  expect(stepMeshes(legacy, false)).toEqual([]);
});
