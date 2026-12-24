import { expect, it } from '@effect/vitest';
import { Raycaster, Vector3 } from 'three';

import board from '../../../../boards/gm702b/board.json';
import { bodyContact, components } from './assembly.ts';
import { headerPins } from './headers.ts';
import { estimatedMark } from './markings.ts';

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

it('turns the two banks of an installed in-line package toward the measured case', () => {
  const chip = {
    ...header,
    reference: 'U4',
    package: 'DIP-6_W7.62mm',
    value: 'LAB6A',
    pads: pads.map((p, i) =>
      Object.assign({}, p, {
        x: p.x * 3.81,
        y: p.y * 1.27,
        number: String(i + 1),
      }),
    ),
    fit: {
      ...header.fit,
      pitch: 2.54,
      kind: 'through',
      evidence: 'inline-rows',
      width: 6.35,
      height: 7.62,
      offsetX: 3.81,
      offset: 2.54,
    },
  };

  const pins = headerPins(chip);
  expect(pins.map((p) => p.row)).toEqual([-1, -1, -1, 1, 1, 1]);

  for (const pin of pins) {
    const tip = new Vector3(pin.reach, 0, pin.rise).applyMatrix4(pin.pose);
    expect(Math.abs(tip.x - 3.81)).toBeLessThan(6.35 / 2);
    expect(tip.z).toBeCloseTo(1.8);
  }

  const meshes = components({ ...board, parts: [chip] }, false);
  const ray = new Raycaster(new Vector3(0.35, -2.54, 7), new Vector3(0, 0, -1));
  const hit = ray.intersectObjects(meshes)[0];
  expect(hit && bodyContact(hit)).toEqual({ meshRef: 'U4', terminal: false });
  expect(estimatedMark(chip, false)).toMatchObject({ text: 'LAB6A', pinOne: 'dot' });
  expect(headerPins({ ...chip, models: ['approved'] })).toHaveLength(0);
  expect(headerPins({ ...chip, mounted: false })).toHaveLength(0);

  for (const mesh of meshes) {
    mesh.geometry.dispose();
    mesh.material.dispose();
    mesh.dispose();
  }
});
