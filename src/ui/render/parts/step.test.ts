import { expect, it } from '@effect/vitest';
import { Raycaster, Vector3 } from 'three';

import legacy from '../../../../boards/bme280/board.json';
import breakout from '../../../../boards/bmv080/board.json';
import gas from '../../../../boards/gm702b/board.json';
import { boardFace } from '../../../core/board.ts';
import { pick } from '../geometry.ts';
import { solderMeshes } from '../solder/solder.ts';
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

it('wets the four socket leads and both retaining tabs on each mounting face', () => {
  for (const [board, back] of [
    [breakout, true],
    [gas, false],
  ] as const) {
    const face = boardFace(board, back);
    const parts = face.parts.filter((part) => part.reference === 'J1');
    const socket = { ...face, parts };
    const meshes = solderMeshes(socket, stepMeshes(socket, back));
    const pads = parts.flatMap((part) => part.pads);
    expect(pads).toHaveLength(6);
    expect(meshes.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(6);

    for (const pad of pads) {
      const at = (x: number, y: number) =>
        new Raycaster(new Vector3(x, -y, 2), new Vector3(0, 0, -1)).intersectObjects(meshes)[0]
          ?.point.z;

      expect(at(pad.x, pad.y)).toBeGreaterThan(0.1);
      expect(at(pad.x, pad.y + pad.width / 2 + 0.02)).toBeUndefined();
    }
  }
});

it('keeps estimated optical and passive finishes separate from probeable metal', () => {
  const models = stepMeshes(breakout, false);
  const lens = models.find((mesh) => mesh.material.map !== null);

  if (!lens) {
    throw new Error('Missing optical window');
  }

  const uv = lens.geometry.getAttribute('uv');
  const color = lens.geometry.getAttribute('color');
  const vertices = Array.from({ length: uv.count }, (_, i) => i);
  expect(vertices.filter((i) => uv.getX(i) > 0).length).toBeGreaterThan(12);

  expect(vertices.some((i) => color.getX(i) > color.getY(i) && color.getY(i) > color.getZ(i))).toBe(
    true,
  );

  const ray = new Raycaster(new Vector3(20, -4, 5), new Vector3(0, 0, -1));
  const hit = ray.intersectObject(lens)[0];

  if (!hit) {
    throw new Error('Missing sensor');
  }

  expect(stepContact(hit, hit.point.z)?.terminal).toBe(false);
});

it('maps the raised panel and the optical window to separate regions of one finish map', () => {
  const asset = Object.values(breakout.meshes).find((item) => 'panelUV' in item);

  if (!asset || !('panelUV' in asset)) {
    throw new Error('Missing panel');
  }

  const mesh = stepMeshes(breakout, false).find((item) => item.name === asset.file);

  if (!mesh) {
    throw new Error('Missing assembly');
  }

  const uv = mesh.geometry.getAttribute('uv');

  for (const [index] of asset.panelUV) {
    if (index === undefined) {
      throw new Error('Missing panel index');
    }

    expect(uv.getY(index)).toBeGreaterThan(0.5);
  }

  const indices = Array.from({ length: uv.count }, (_, i) => i);
  expect(indices.some((i) => uv.getY(i) > 0 && uv.getY(i) < 0.5)).toBe(true);
});

it('uses compact indices without changing STEP winding or sharing mirrored buffers', () => {
  const mesh = stepMeshes(breakout, false)[0];
  const rear = stepMeshes(breakout, true)[0];

  if (!mesh || !rear) {
    throw new Error('Missing fixture');
  }

  const original = mesh.geometry.index?.array;
  const mirrored = rear.geometry.index?.array;
  expect(original).toBeInstanceOf(Uint16Array);

  expect(mirrored?.slice(0, 3)).toEqual(
    new Uint16Array([original?.[1] ?? -1, original?.[0] ?? -1, original?.[2] ?? -1]),
  );

  const x = mesh.geometry.getAttribute('position').getX(0);
  const mirroredX = rear.geometry.getAttribute('position').getX(0);
  expect(mirroredX).toBe(-x);
});

it('takes a triangle as probeable metal only when all of its corners are', () => {
  const meshes = stepMeshes(boardFace(breakout, true), true);
  const ray = new Raycaster(new Vector3(5.08, -7.85, 5), new Vector3(0, 0, -1));
  const [hit] = ray.intersectObjects(meshes);
  const mesh = meshes.find((item) => item === hit?.object);

  if (!hit?.face || !mesh) {
    throw new Error('Missing connector');
  }

  const { face } = hit;

  const terminal = (corners: Partial<typeof face>) =>
    stepContact({ ...hit, face: { ...face, ...corners } }, hit.point.z)?.terminal;

  const vertices = Array.from(
    { length: mesh.geometry.getAttribute('position').count },
    (_, i) => i,
  );

  const plastic = vertices.find((i) => terminal({ a: i, b: i, c: i }) === false);

  if (plastic === undefined) {
    throw new Error('Missing plastic');
  }

  expect(terminal({})).toBe(true);
  expect(terminal({ a: plastic })).toBe(false);
  expect(terminal({ b: plastic })).toBe(false);
  expect(terminal({ c: plastic })).toBe(false);
});
