import { expect, it } from '@effect/vitest';
import { Mesh, Raycaster, Vector3 } from 'three';

import meter from '../../../boards/acs37800/board.json';
import boost from '../../../boards/ap3012k/board.json';
import sensor from '../../../boards/bme280/board.json';
import gas from '../../../boards/gm702b/board.json';
import type { Board, Pad } from '../../core/board.ts';
import { deposits, depositMeshes } from './deposits.ts';
import { metalDetail } from './detail.ts';
import { pick, estimatedJoints } from './geometry.ts';
import { stepMeshes, stepContact } from './step.ts';
import { populate } from './surface.ts';

it('estimates tab and edge solder without giving it any physical probe hits', () => {
  const board: Board = {
    ...gas,
    meshes: {},
    parts: gas.parts.map((p) => Object.assign({}, p, { models: [] })),
  };

  const scene = populate(board, false);
  const tabs = scene.inferred.filter((item) => item.profile === 'tab');
  expect(tabs).toHaveLength(4);
  expect(scene.inferred.filter((item) => item.profile === 'edge')).toHaveLength(8);
  const meshes = depositMeshes(tabs);

  for (const { pad } of tabs) {
    const ray = new Raycaster(new Vector3(pad.x, -pad.y, 1), new Vector3(0, 0, -1));
    expect(ray.intersectObjects(meshes)).toHaveLength(0);
  }

  expect(
    deposits(
      { ...board, parts: board.parts.map((p) => Object.assign({}, p, { mounted: false })) },
      [],
    ),
  ).toHaveLength(0);

  scene.dispose();
});

const rectangle = (x: number, y: number) => [
  { x: -x, y: -y },
  { x, y: -y },
  { x, y },
  { x: -x, y },
];

const land: Pad = {
  x: 0,
  y: 0,
  id: 'pad',
  number: '1',
  net: 'A',
  width: 3,
  height: 2,
  drill: 1,
  outline: [rectangle(1.5, 1)],
};

it('keeps decorative solder off the drill and out of the probe index at every detail level', () => {
  const detail = metalDetail();
  const [mesh] = depositMeshes([{ pad: land, profile: 'barrel' }], detail);

  if (!mesh) {
    throw new Error('Missing deposit');
  }

  const down = new Vector3(0, 0, -1);
  const bore = new Raycaster(new Vector3(0, 0, 1), down);
  const rim = new Raycaster(new Vector3(0.55, 0, 1), down);
  const original = mesh.geometry;

  for (const scale of [4, 150, 4]) {
    detail.show(scale);
    const surface = new Mesh(mesh.geometry);

    expect(mesh.geometry === original).toBe(scale === 4);
    expect(bore.intersectObject(surface)).toHaveLength(0);
    expect(rim.intersectObject(surface)[0]?.point.z).toBeGreaterThan(0.1);
    expect(rim.intersectObject(mesh)).toHaveLength(0);
  }

  detail.dispose();
});

const height = (pad: Pad, x: number, y: number) => {
  const profile = pad.drill ? 'barrel' : 'island';
  const [instance] = depositMeshes([{ pad, profile }]);

  if (!instance) {
    throw new Error('Missing deposit');
  }

  const ray = new Raycaster(new Vector3(x, -y, 1), new Vector3(0, 0, -1));

  return ray.intersectObject(new Mesh(instance.geometry))[0]?.point.z;
};

it('preserves circular and slotted bores, internal voids and concave notches', () => {
  expect(height(land, 0, 0)).toBeUndefined();
  expect(height(land, 0.55, 0)).toBeGreaterThan(0.1);
  expect(height({ ...land, slot: rectangle(1, 0.5) }, 0.8, 0)).toBeUndefined();
  const voided = { ...land, drill: 0, outline: [...land.outline, rectangle(0.3, 0.3)] };
  expect(height(voided, 0, 0)).toBeUndefined();
  expect(height(voided, 0.8, 0)).toBeGreaterThan(0);

  const notch = [
    { x: -1, y: -1 },
    { x: 1, y: -1 },
    { x: 1, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 1 },
    { x: -1, y: 1 },
  ];

  expect(height({ ...land, drill: 0, outline: [notch] }, 0.5, 0.5)).toBeUndefined();
});

it('preserves independent solder estimates when only two feet of a package match', () => {
  const chip = meter.parts.find((p) => p.reference === 'U1');

  if (!chip?.estimatedTerminals) {
    throw new Error('Missing matched chip');
  }

  const matched = chip.estimatedTerminals.slice(0, 2);
  const part = { ...chip, estimatedTerminals: matched };
  const board = { ...meter, parts: [part] };

  const remaining = chip.pads
    .filter((p) => !matched.some((t) => t.padId === p.id))
    .map((p) => p.id);

  const planned = estimatedJoints(part).map((j) => j.pad.id);
  expect(planned).toEqual(remaining);
  const scene = populate(board, false);
  expect(scene.joints).toHaveLength(2);
  expect(scene.inferred.map((d) => d.pad.id)).toEqual(remaining);
  scene.dispose();
});

const bytes = (array: Float32Array | Uint32Array | Int8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(array.buffer)));

it('requires a hit on the actual pin triangle before accepting metal inside a bore', () => {
  const source = sensor.parts.find((p) => p.reference === 'J1');
  const pad = source?.pads[0];

  if (!source || !pad) {
    throw new Error('Missing header');
  }

  const mesh = {
    file: 'pin',
    terminalFinish: '',
    terminalMaxZ: null,
    positions: bytes(new Float32Array([-0.2, -0.2, 0.15, 0.2, -0.2, 0.15, 0, 0.2, 0.15])),
    normals: bytes(new Int8Array([0, 0, 127, 0, 0, 127, 0, 0, 127])),
    colors: bytes(new Int8Array(9)),
    indices: bytes(new Uint32Array([0, 1, 2])),
  };

  const part = {
    ...source,
    models: ['pin'],
    estimatedTerminals: [{ pin: true, padId: pad.id, vertices: [0, 1, 2] }],
  };

  const board = { ...sensor, parts: [part], meshes: { pin: mesh } };
  const ray = new Raycaster(new Vector3(pad.x, -pad.y, 1), new Vector3(0, 0, -1));
  const hit = ray.intersectObjects(stepMeshes(board, false))[0];

  if (!hit) {
    throw new Error('Missing exposed pin');
  }

  const owner = stepContact(hit, hit.point.z);
  expect(pick(board, pad)?.pad).toBeNull();
  expect(pick(board, { ...pad, ...owner })?.pad?.id).toBe(pad.id);
  expect(pick(board, { ...pad, ...owner, terminal: false })?.pad).toBeNull();
  const plastic = { ...board, parts: [{ ...part, estimatedTerminals: [] }] };
  const boss = ray.intersectObjects(stepMeshes(plastic, false))[0];

  if (!boss) {
    throw new Error('Missing boss');
  }

  expect(pick(plastic, { ...pad, ...stepContact(boss, boss.point.z) })?.pad).toBeNull();
});

it('preserves the other end of a partially matched LED without granting synthetic contact', () => {
  const led = boost.parts.find((p) => p.reference === 'D1');
  const first = led?.pads[0];
  const second = led?.pads[1];

  if (!led || !first || !second) {
    throw new Error('Missing fixture');
  }

  const part = { ...led, estimatedTerminals: [{ padId: first.id, vertices: [0, 1, 2] }] };
  const board = { ...boost, parts: [part] };
  const scene = populate(board, false);
  expect(scene.inferred.map((d) => d.pad.id)).toEqual([second.id]);
  expect(pick(board, { x: led.x, y: led.y })?.pad).toBeNull();
  scene.dispose();
});
