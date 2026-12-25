import { expect, it } from '@effect/vitest';
import { Mesh, Raycaster, Vector3 } from 'three';

import meter from '../../../../boards/acs37800/board.json';
import boost from '../../../../boards/ap3012k/board.json';
import sensor from '../../../../boards/bme280/board.json';
import gas from '../../../../boards/gm702b/board.json';
import type { Board, Pad } from '../../../core/board.ts';
import { pick, estimatedJoints } from '../geometry.ts';
import { resolvePlacement } from '../parts/markings.ts';
import { stepMeshes, stepContact } from '../parts/step.ts';
import { populate } from '../surface.ts';
import { deposits, depositMeshes } from './deposits.ts';
import { metalDetail } from './detail.ts';

it('estimates tab and edge solder without giving it any physical probe hits', () => {
  const board: Board = {
    ...gas,
    meshes: {},
    parts: gas.parts.map((p) => Object.assign({}, p, { models: [] })),
  };

  const scene = populate(board, false, []);
  const tabs = scene.inferred.filter((item) => item.profile === 'tab');
  expect(tabs).toHaveLength(4);
  expect(scene.joints.filter((item) => item.profile === 'flush')).toHaveLength(8);
  expect(scene.inferred.filter((item) => item.profile === 'edge')).toHaveLength(0);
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

it.each([false, true])(
  'wets an inferred post up to its shoulder without filling empty holes (slot=%s)',
  (slotted) => {
    const pad = slotted ? { ...land, slot: rectangle(0.82, 0.5), number: 'SH' } : land;

    const part = {
      x: 0,
      y: 0,
      angle: 0,
      pads: [pad],
      package: 'Lab',
      reference: 'J9',
      value: '',
      models: [],
      mounted: true,
      fit: {
        kind: 'socket',
        evidence: slotted ? 'shield-fab' : 'bent-rows',
        axis: 0,
        offset: 0,
        offsetX: 2,
        opening: 1,
        pitch: 2,
        width: 2,
        height: 3,
      },
    };

    const scene = { ...gas, parts: [part] };
    const detail = metalDetail();
    const estimated = deposits(scene, []);
    expect(estimated).toHaveLength(1);
    const [mesh] = depositMeshes(estimated, detail);

    if (!mesh) {
      throw new Error('Missing deposit');
    }

    const down = new Vector3(0, 0, -1);
    const ray = (x: number) => new Raycaster(new Vector3(x, 0, 1), down);

    for (const scale of [4, 150, 4]) {
      detail.show(scale);
      const surface = new Mesh(mesh.geometry);
      const height = (x: number) => ray(x).intersectObject(surface)[0]?.point.z;
      expect(height(0)).toBeUndefined();
      const shoulder = slotted ? 0.69 : 0.35;
      expect(height(shoulder)).toBeGreaterThan(0.1);
      expect(height(shoulder)).toBeGreaterThan(height(0.78) ?? Infinity);
      const picks = ray(shoulder).intersectObject(mesh);
      expect(picks).toHaveLength(0);
      expect(height(1.49)).toBeLessThan(0.02);
    }

    detail.dispose();
    expect(deposits({ ...scene, parts: [{ ...part, mounted: false }] }, [])).toHaveLength(0);
    const fallback = deposits({ ...scene, parts: [{ ...part, models: ['published'] }] }, []);
    const [plain] = depositMeshes(fallback);

    if (!plain) {
      throw new Error('Missing plain ring');
    }

    const bore = ray(0.35).intersectObject(new Mesh(plain.geometry));
    expect(bore).toHaveLength(0);
  },
);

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

const at = (offset: number, radius: number) =>
  rectangle(radius, radius).map(({ x, y }) => ({ x: x + offset, y }));

it('keeps separated mask windows and the void in each one on the same copper identity', () => {
  const windows = [at(-0.74, 0.6), at(-0.74, 0.2), at(0.74, 0.6), at(0.74, 0.2)];
  const segmented = { ...land, drill: 0, exposed: windows };

  for (const x of [-0.74, 0.74]) {
    expect(height(segmented, x, 0.03)).toBeUndefined();
    expect(height(segmented, x, 0.41)).toBeGreaterThan(0.01);
  }

  expect(height(segmented, 0, 0.41)).toBeUndefined();
});

it('withholds a barrel if the mask opening does not surround the whole drill', () => {
  const component = {
    x: 0,
    y: 0,
    angle: 0,
    reference: 'J8',
    value: '',
    package: 'Lab',
    mounted: true,
    models: [],
    fit: { kind: 'through', evidence: 'drilled-fab', width: 2, height: 2, offsetX: 0, offset: 0 },
  };

  const count = (pad: Pad) =>
    deposits({ ...gas, parts: [{ ...component, pads: [pad] }] }, []).length;

  expect(count({ ...land, exposed: [at(0, 0.65)] })).toBe(1);
  expect(count({ ...land, exposed: [at(0, 0.4)] })).toBe(0);
  expect(count({ ...land, exposed: [at(0.9, 0.25)] })).toBe(0);
  expect(count({ ...land, slot: rectangle(1, 0.5), exposed: [at(0, 0.7)] })).toBe(0);
});

it('keeps the solder barrels of a drilled push button', () => {
  const component = {
    x: 0,
    y: 0,
    angle: 0,
    reference: 'SW8',
    value: '',
    package: 'Lab',
    mounted: true,
    models: [],
    pads: [{ ...land, exposed: [at(0, 0.65)] }],
  };

  const planned = (kind: string, evidence: string) => {
    const fit = { kind, evidence, width: 6, height: 6, offsetX: 0, offset: 0 };

    return deposits({ ...gas, parts: [{ ...component, fit }] }, []).map((d) => d.profile);
  };

  for (const evidence of ['drilled-fab', 'drilled-silk']) {
    expect(planned('switch', evidence)).toEqual(['barrel']);
    expect(planned('switch', evidence)).toEqual(planned('through', evidence));
  }

  expect(planned('switch', 'case-frame')).toEqual([]);
});

const padAt = (x: number) => {
  const exposed = [at(6 + x, 1)];
  const outline = [rectangle(1.5, 1).map((p) => ({ x: p.x + 6 + x, y: p.y + 6 }))];

  return { ...land, id: `pad ${x}`, x: 6 + x, y: 6, exposed, outline };
};

it('draws and probes a plain case with a type exactly as one without it', () => {
  const pads = [padAt(-2), padAt(2)];

  const component = {
    x: 6,
    y: 6,
    angle: 0,
    reference: 'J8',
    value: '',
    package: 'Lab',
    mounted: true,
    models: [],
    pads,
  };

  const drawn = (fit: Record<string, unknown>) => {
    const size = { evidence: 'drilled-fab', width: 5, height: 1.5, offsetX: 0, offset: 0 };
    const part = { ...component, fit: { kind: 'through', ...size, ...fit } };
    const board: Board = { ...gas, meshes: {}, parts: [part] };
    const scene = populate(board, false, []);
    const shape = scene.parts.map((mesh) => mesh.geometry.getAttribute('position').array);
    const picks = [-3, -2, 0, 2, 3].map((x) => pick(board, { x: 6 + x, y: 6.9 })?.pad?.id);

    scene.dispose();

    return {
      seen: { shape, picks, joints: scene.joints.length, solder: scene.inferred.length },
      kind: resolvePlacement(board, part, false).body?.kind,
    };
  };

  for (const kind of ['through', 'neutral']) {
    const plain = drawn({ kind });

    expect(plain.kind).toBe(kind);

    for (const type of ['socket', 'switch', 'led', 'header', 'module', 'chip']) {
      const typed = drawn({ kind, type });

      expect(typed.seen).toEqual(plain.seen);
      expect(typed.kind).toBe(type);
    }
  }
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
  const scene = populate(board, false, []);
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
  const scene = populate(board, false, []);
  expect(scene.inferred.map((d) => d.pad.id)).toEqual([second.id]);
  expect(pick(board, { x: led.x, y: led.y })?.pad).toBeNull();
  scene.dispose();
});
