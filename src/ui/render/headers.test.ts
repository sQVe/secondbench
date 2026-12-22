import { expect, it } from '@effect/vitest';
import { Raycaster, Vector3 } from 'three';

import board from '../../../boards/gm702b/board.json';
import { bodyContact, components } from './assembly.ts';
import { headerPins } from './headers.ts';

const pads = [0, 2].flatMap((x) =>
  [0, 2, 4].map((y) => ({
    x,
    y,
    drill: 0.8,
    width: 1,
    height: 1,
    id: x + '/' + y,
    number: '1',
    net: '',
    outline: [],
  })),
);

const header = {
  x: 0,
  y: 0,
  angle: 0,
  reference: 'J8',
  package: 'LAB',
  value: '',
  mounted: true,
  models: [],
  pads,
  fit: {
    kind: 'header',
    evidence: 'bent-rows',
    offsetX: 4,
    offset: 2,
    width: 2,
    height: 6,
    axis: 0,
    opening: 1,
    pitch: 2,
  },
};

it('puts the long bends above the near pins and stops socket pins at the case', () => {
  const heights = headerPins(header).map((pin) => pin.rise);
  expect(heights).toEqual([3, 3, 3, 1, 1, 1]);
  const socket = { ...header, fit: { ...header.fit, kind: 'socket' } };
  const lengths = headerPins(socket).map((pin) => pin.reach);
  expect(lengths).toEqual([3, 3, 3, 1, 1, 1]);
  expect(headerPins({ ...header, mounted: false })).toEqual([]);
  expect(headerPins({ ...header, models: ['reviewed'] })).toEqual([]);
});

it('allows inspection of the estimated pins without granting contact through them', () => {
  const meshes = components({ ...board, parts: [header] }, false);
  const ray = new Raycaster(new Vector3(2, -2, 8), new Vector3(0, 0, -1));
  const hit = ray.intersectObjects(meshes)[0];

  if (!hit) {
    throw new Error('Expected to hit the far pin');
  }

  expect(hit.point.z).toBeGreaterThan(3);
  expect(bodyContact(hit)).toEqual({ meshRef: 'J8', terminal: false });

  for (const mesh of meshes) {
    mesh.geometry.dispose();
    mesh.material.dispose();
    mesh.dispose();
  }
});
