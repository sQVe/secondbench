import { expect, it } from '@effect/vitest';
import { Box3, DoubleSide, Group, Raycaster, Vector3 } from 'three';

import board from '../../../../boards/gm702b/board.json';
import type { Part } from '../../../core/board.ts';
import { estimatedJoints, pick } from '../geometry.ts';
import { evidence as inspection } from '../inspection.ts';
import { deposits } from '../solder/deposits.ts';
import { solderMeshes, terminalMeshes } from '../solder/solder.ts';
import { land } from '../solder/wetting.ts';
import { hitContact, populate } from '../surface.ts';
import { bodyContact, components } from './assembly.ts';
import { headerPins } from './headers.ts';
import { packageBody } from './packages.ts';
import { port } from './ports.ts';

const pad = (x: number, y: number, width = 1, height = 0.4) => ({
  x,
  y,
  width,
  height,
  number: '1',
  net: 'signal',
  id: x + '/' + y,
  drill: 0,
  outline: [
    [
      { x: x - width / 2, y: y - height / 2 },
      { x: x + width / 2, y: y - height / 2 },
      { x: x + width / 2, y: y + height / 2 },
      { x: x - width / 2, y: y + height / 2 },
    ],
  ],
});

const body = {
  kind: 'led',
  evidence: 'four-lands',
  width: 2,
  height: 1.6,
  offset: 0,
  offsetX: 0,
  axis: 0,
};

const part = {
  x: 6,
  y: 6,
  angle: 0,
  reference: 'K8',
  value: '',
  package: 'Lab',
  mounted: true,
  models: [],
  pads: [5.15, 6.85].flatMap((x) => [5.6, 6.4].map((y) => pad(x, y))),
  fit: body,
};

const sample = (p: Part, x: number, y: number) => {
  const meshes = components({ ...board, parts: [p] }, false);
  const ray = new Raycaster(new Vector3(x, -y, 24), new Vector3(0, 0, -1));
  const hit = ray.intersectObjects(meshes)[0];

  for (const mesh of meshes) {
    mesh.dispose();
    mesh.material.dispose();
    mesh.geometry.dispose();
  }

  return hit && { z: hit.point.z, owner: bodyContact(hit) };
};

it('wets only the protruding toes when a housing covers the pad centers', () => {
  const joints = estimatedJoints(part);
  expect(joints).toHaveLength(4);
  expect(joints.map((j) => Math.sign(Math.cos(j.angle)))).toEqual([-1, -1, 1, 1]);

  for (const j of joints) {
    expect(j.length).toBeCloseTo(0.35);
    const edge = land(j).map((p) => p.x);
    expect(Math.min(...edge)).toBeCloseTo(0);
  }

  const placed = { ...board, parts: [part] };
  expect(pick(placed, { x: 5.15, y: 5.6 })?.pad).toBeNull();
  expect(pick(placed, { x: 4.85, y: 5.6 })?.pad).toBe(part.pads[0]);
  expect(estimatedJoints({ ...part, pads: [pad(6, 6)] })).toHaveLength(0);
});

it('retains copper-only lands for Boardview without creating contacts or solder', () => {
  const landUnderMask = { ...pad(18, 9), id: 'under-mask' };
  const masked = { ...part, mounted: false, pads: [], copperOnly: [landUnderMask] };
  const scene = { ...board, parts: [masked], mounts: [] };
  expect(pick(scene, landUnderMask)?.pad).toBeNull();
  expect(pick(scene, landUnderMask, true)?.pad).toBe(landUnderMask);
  expect(deposits(scene, [])).toHaveLength(0);
  expect(estimatedJoints(masked)).toHaveLength(0);
  const { fit: _fit, ...unfitted } = masked;
  expect(packageBody({ ...unfitted, mounted: true, package: 'C_0402' })).toBeNull();
  const exposed = { ...masked, pads: [pad(18, 9)] };
  expect(pick({ ...scene, parts: [exposed] }, landUnderMask, true)?.pad).toBe(exposed.pads[0]);
  expect(pick({ ...scene, parts: [exposed] }, landUnderMask)?.pad).toBe(exposed.pads[0]);
});

it('lets a drawn opening expose just one island without creating a lead or a duplicate identity', () => {
  const aperture = pad(18.35, 9, 0.2, 0.2).outline;
  const windowPad = { ...pad(18, 9), exposed: aperture, id: 'window' };
  const mask = { ...part, mounted: false, pads: [], copperOnly: [windowPad] };
  const scene = { ...board, parts: [mask], mounts: [] };
  const point = { x: 18.35, y: 9 };
  expect(pick(scene, point)?.pad).toBe(windowPad);
  expect(pick(scene, windowPad)?.pad).toBeNull();
  expect(pick(scene, windowPad, true)?.pad).toBe(windowPad);
  expect(estimatedJoints(mask)).toHaveLength(0);
  expect(deposits(scene, [])).toHaveLength(0);
  const conflict = { ...mask, pads: [pad(18, 9)] };
  expect(pick({ ...scene, parts: [conflict] }, point)?.pad).toBeNull();
  expect(pick({ ...scene, parts: [conflict] }, windowPad)?.pad).toBe(conflict.pads[0]);
});

it('keeps resistor network metallization on the body sides with a separate fillet on each pad', () => {
  const array = { ...part, fit: { ...body, kind: 'array', evidence: 'paired-array', pitch: 0.8 } };
  const scene = { ...board, parts: [array] };
  expect(estimatedJoints(array)).toHaveLength(4);
  expect(terminalMeshes(scene)).toHaveLength(0);
  expect(sample(array, 5.08, 5.6)?.z).toBeGreaterThan(sample(array, 5.08, 6)?.z ?? 0);
  expect(sample(array, 4.92, 5.6)).toBeUndefined();
  expect(pick(scene, { x: 4.85, y: 5.6 })?.pad).toBe(array.pads[0]);
});

it('blocks inset pads under the entire moulded inductor while preserving copper in Boardview', () => {
  const inset = {
    ...part,
    pads: [pad(4, 6, 1, 4), pad(8, 6, 1, 4)],
    fit: { ...body, kind: 'inductor', evidence: 'bottom-lands', width: 6, height: 6 },
  };

  const scene = { ...board, parts: [inset] };
  expect(estimatedJoints(inset)).toHaveLength(0);
  expect(deposits(scene, [])).toHaveLength(2);
  expect(sample(inset, 3.2, 6)?.z).toBeGreaterThan(2);
  expect(pick(scene, { x: 4, y: 6 })?.pad).toBeNull();
  expect(pick(scene, { x: 4, y: 6 }, true)?.pad).toBe(inset.pads[0]);
});

it('keeps buried two-terminal lands below the case and only wets the visible ends', () => {
  const fitted = {
    ...part,
    reference: 'D8',
    pads: [pad(5.8, 6, 0.21, 0.3), pad(6.2, 6, 0.21, 0.3)],
    fit: { ...body, kind: 'chip', evidence: 'fabrication', width: 0.6, height: 0.3, depth: 0.15 },
  };

  const scene = { ...board, parts: [fitted], mounts: [] };
  expect(estimatedJoints(fitted)).toHaveLength(0);
  expect(deposits(scene, [])).toHaveLength(2);

  for (const contact of fitted.pads) {
    expect(pick(scene, contact)?.pad).toBeNull();
    expect(pick(scene, contact, true)?.pad).toBe(contact);
  }

  const wide = { ...fitted, pads: [pad(5.8, 6, 0.38), pad(6.2, 6, 0.38)] };
  const open = { ...scene, parts: [wide] };
  const joints = estimatedJoints(wide);
  expect(joints.map((j) => Math.cos(j.angle))).toEqual([-1, 1]);
  expect(pick(open, { x: 5.79, y: 6 })?.pad).toBeNull();
  expect(pick(open, { x: 5.62, y: 6 })?.pad).toBe(wide.pads[0]);

  for (const mesh of [...terminalMeshes(open), ...solderMeshes(open)]) {
    const box = new Box3().setFromObject(mesh);
    expect(box.max.z).toBeLessThan(0.185);
    mesh.geometry.dispose();
    mesh.material.dispose();
    mesh.dispose();
  }
});

it('keeps a named chip from routing a leg back under a case with no drawing', () => {
  const { fit: _fit, ...plain } = part;

  const diode = {
    ...plain,
    reference: 'D23',
    package: 'Local:SOD-123',
    pads: [pad(5, 6, 0.9), pad(7, 6, 0.9)],
  };

  const scene = { ...board, parts: [diode], mounts: [] };
  expect(packageBody(diode)).toMatchObject({ kind: 'chip' });
  expect(pick(scene, { x: 5, y: 6 })?.pad).toBeNull();
  expect(pick(scene, { x: 4.6, y: 6 })?.pad).toBe(diode.pads[0]);
  expect(pick(scene, { x: 5, y: 6 }, true)?.pad).toBe(diode.pads[0]);
});

it('decides each lead of a named multi-pin chip on its own land', () => {
  const { fit: _fit, ...plain } = part;

  const place = (left: number, right: number, width = 0.8) => {
    const lands = [pad(6 - left, 5.05, 0.8), pad(6 - left, 6.95, 0.8), pad(6 + right, 6, width)];
    const chip = { ...plain, reference: 'Q4', package: 'Lab:SOT-23', pads: lands };
    const joints = estimatedJoints(chip);
    const profiles = lands.map((p) => joints.find((j) => j.pad === p)?.profile);
    const outwards = joints.every((j) => Math.sign(j.pad.x - 6) === Math.round(Math.cos(j.angle)));

    return { lands, profiles, outwards, scene: { ...board, parts: [chip], mounts: [] } };
  };

  const covered = place(0.6, 0.6);
  expect(covered.profiles).toEqual(['fine', 'fine', 'fine']);
  expect(covered.outwards).toBe(true);

  for (const target of covered.lands) {
    const side = Math.sign(target.x - 6);
    expect(pick(covered.scene, { x: 6 + side * 0.65, y: target.y })?.pad).toBeNull();
    expect(pick(covered.scene, { x: 6 + side * 0.9, y: target.y })?.pad).toBe(target);
    expect(pick(covered.scene, target, true)?.pad).toBe(target);
  }

  const usual = place(1, 1);
  expect(usual.profiles).toEqual(['standard', 'standard', 'standard']);
  expect(usual.outwards).toBe(true);
  expect(pick(usual.scene, { x: 6.8, y: 6 })?.pad).toBe(usual.lands[2]);

  const mixed = place(1, 0.6);
  expect(mixed.profiles).toEqual(['standard', 'standard', 'fine']);
  expect(mixed.outwards).toBe(true);

  const buried = place(1, 0.45, 0.4);
  expect(buried.profiles).toEqual(['standard', 'standard', undefined]);
  expect(pick(buried.scene, { x: 6.45, y: 6 })?.pad).toBeNull();
  expect(pick(buried.scene, { x: 5.25, y: 5.05 })?.pad).toBe(buried.lands[0]);
});

it('faces passive caps outwards even when large pads extend under the core', () => {
  const broad = {
    ...part,
    reference: 'R8',
    pads: [pad(4.4, 6, 2.3, 4.2), pad(7.6, 6, 2.3, 4.2)],
    fit: { ...body, kind: 'resistor', evidence: 'fabrication', width: 5, height: 5 },
  };

  const joints = estimatedJoints(broad);
  expect(joints.map((j) => Math.cos(j.angle))).toEqual([-1, 1]);

  for (const joint of joints) {
    expect(joint.length).toBeCloseTo(1.125);
    expect(joint.contactLength).toBeCloseTo(0.875);
  }

  const scene = { ...board, parts: [broad], mounts: [] };
  expect(pick(scene, { x: 4.7, y: 6 })?.pad).toBeNull();
  expect(pick(scene, { x: 3.75, y: 6 })?.pad).toBe(broad.pads[0]);
});

it('instances matching diode bodies across placements while preserving owners and solder IDs', () => {
  const diode = {
    ...part,
    fit: { ...body, kind: 'chip', evidence: 'opposite-paste', solderIds: ['a', 'b'] },
  };

  const next = {
    ...diode,
    footprintId: 'second',
    x: 12,
    fit: { ...diode.fit, solderIds: ['c', 'd'] },
  };

  const meshes = components({ ...board, parts: [diode, next] }, false);
  expect(meshes.map((m) => m.count)).toEqual([2]);

  const hit = new Raycaster(new Vector3(12, -6, 8), new Vector3(0, 0, -1)).intersectObjects(
    meshes,
  )[0];

  expect(hit && bodyContact(hit)).toEqual({ meshRef: 'second', terminal: false });
});

it('keeps shell anchors separate from the tails of a shielded connector', () => {
  const fitted = {
    ...part,
    fit: { ...body, kind: 'socket', evidence: 'shield-fab', opening: 1 },
    pads: [pad(5.2, 6), { ...pad(6.9, 6), number: '0' }],
  };

  const joints = estimatedJoints(fitted);
  expect(joints).toHaveLength(1);
  expect(joints[0]?.x).toBeCloseTo(5);

  const remaining = deposits({ ...board, parts: [fitted] }, joints);
  expect(remaining.map((item) => item.pad.number)).toEqual(['0']);
});

it('can solder both faces of an edge plug without giving the bare span a contact', () => {
  const tails = {
    ...part,
    mounted: false,
    pads: [pad(6, 6, 0.3, 1)],
    estimatedTail: { start: -1.1, axis: 1 },
  };

  expect(packageBody(tails)).toBeNull();
  const joints = estimatedJoints(tails);
  expect(joints).toHaveLength(1);
  expect(joints[0]?.y).toBeCloseTo(4.9);
  expect(pick({ ...board, parts: [tails] }, { x: 6, y: 5.3 })?.pad).toBeNull();
  expect(pick({ ...board, parts: [tails] }, { x: 6, y: 6 })?.pad).toBe(tails.pads[0]);
});

it('fits the tails of a side-facing plug to the edge of each face', () => {
  for (const sign of [-1, 1]) {
    const tails = {
      ...part,
      mounted: false,
      pads: [pad(6, 6, 1, 0.3)],
      estimatedTail: { start: sign * 1.1, axis: 0 },
    };

    const joints = estimatedJoints(tails);
    expect(joints).toHaveLength(1);
    expect(joints[0]?.x).toBeCloseTo(6 + sign * 1.1);
    expect(Math.cos(joints[0]?.angle ?? 0)).toBeCloseTo(-sign);
    expect(pick({ ...board, parts: [tails] }, { x: 6 + sign * 0.8, y: 6 })?.pad).toBeNull();
  }
});

it('cannot send a hit on an inferred tail to the copper underneath it', () => {
  const target = pad(6, 6, 0.45, 1);

  const terminal = {
    ...part,
    footprintId: 'connector',
    mounted: false,
    pads: [target],
    estimatedTail: { start: -1.1, axis: 1 },
  };

  const other = {
    ...part,
    footprintId: 'testpoint',
    mounted: false,
    pads: [pad(6, 5.25, 0.25, 0.3)],
  };

  const scene = { ...board, parts: [other, terminal] };
  const assembly = populate(scene, false, []);
  const root = new Group();
  root.add(assembly.group);
  root.updateMatrixWorld(true);

  const ray = (y: number) => {
    const hit = new Raycaster(new Vector3(6, -y, 10), new Vector3(0, 0, -1)).intersectObject(
      root,
    )[0];

    if (!hit) {
      throw new Error('Expected solder or lead');
    }

    const location = hitContact(root, hit, scene.thickness, false);

    if (!location) {
      throw new Error('Expected a front hit');
    }

    return pick(scene, location);
  };

  expect(ray(5.25)).toEqual({ part: terminal, pad: null });
  expect(ray(6.1)).toEqual({ part: terminal, pad: target });
  assembly.dispose();
});

it('keeps a smaller via visible within a broad thermal land whatever their file order', () => {
  const broad = pad(6, 6, 3, 3);
  const via = { ...pad(6, 5.25, 0.65, 0.65), drill: 0.2 };

  for (const pads of [
    [broad, via],
    [via, broad],
  ]) {
    const scene = {
      ...board,
      parts: [{ ...part, mounted: false, pads }],
      mounts: [{ x: 6, y: 5.25, radius: 0.1 }],
    };

    const edge = { x: 6.25, y: 5.25 };
    expect(pick(scene, edge, true)?.pad).toBe(via);
    expect(pick(scene, broad, true)?.pad).toBe(broad);
    expect(pick(scene, edge)?.pad).toBe(via);
    expect(pick(scene, via, true)?.pad).toBeNull();
  }
});

it('treats a rotated case boundary as covered while preserving the exposed passive end', () => {
  const delta = 1e-12;
  const right = pad(7, 6, 1, 1);

  const rotated = {
    ...part,
    angle: 360,
    reference: 'Y12',
    pads: [pad(5, 6), right],
    fit: { ...body, kind: 'crystal', evidence: 'fabrication' },
  };

  const covered = { ...board, parts: [rotated] };
  expect(pick(covered, { x: 7 + delta, y: 6 })?.pad).toBeNull();
  expect(pick(covered, { x: 7.001, y: 6 })?.pad).toBe(right);
  const resistor = { ...rotated, reference: 'R12', fit: { ...rotated.fit, kind: 'resistor' } };
  expect(pick({ ...board, parts: [resistor] }, { x: 7 + delta, y: 6 })?.pad).toBe(right);
  expect(pick({ ...board, parts: [resistor] }, { x: 7.501, y: 6 })?.pad).toBeNull();
});

it('only accepts metal above a closed rim on the raised lead that belongs to the opening', () => {
  const exposed = pad(7.5, 6, 0.9, 0.36).outline;
  const left = { ...pad(7.5, 6, 1.3, 0.6), exposed };
  const right = { ...pad(12.5, 6, 1.3, 0.6), exposed: pad(12.5, 6, 0.9, 0.36).outline };

  const chip = {
    ...part,
    x: 10,
    y: 6,
    reference: 'U2',
    pads: [left, right],
    fit: { ...body, kind: 'chip', evidence: 'opposing-rows', width: 3.9, height: 4.9 },
  };

  const scene = { ...board, parts: [chip], mounts: [] };
  const assembly = populate(scene, false, []);
  const root = new Group();
  root.add(assembly.group);
  root.updateMatrixWorld(true);

  const ray = (x: number, y: number) => {
    const hit = new Raycaster(new Vector3(x, -y, 10), new Vector3(0, 0, -1)).intersectObject(
      root,
    )[0];

    return hit && hitContact(root, hit, scene.thickness, false);
  };

  for (const [x, target] of [
    [8, left],
    [12, right],
  ] as const) {
    const shoulder = ray(x, 6);
    expect(shoulder?.z).toBeGreaterThan(0.1);
    expect(shoulder && pick(scene, shoulder)?.pad).toBe(target);
    expect(shoulder && pick(scene, { ...shoulder, leadPadId: 'unrelated' })?.pad).toBeNull();
    expect(shoulder && pick(scene, { ...shoulder, terminal: false })?.pad).toBeNull();

    const neighbor = {
      ...part,
      footprintId: 'nearby',
      mounted: false,
      pads: [pad(x, 6, 0.1, 0.1)],
    };

    expect(shoulder && pick({ ...scene, parts: [chip, neighbor] }, shoulder)?.pad).toBeNull();
    expect(pick(scene, { x, y: 6 })?.pad).toBeNull();
    expect(pick(scene, { x, y: 6.25 })?.pad).toBeNull();
    expect(pick(scene, { x, y: 6.25 }, true)?.pad).toBe(target);
    expect(pick(scene, target)?.pad).toBe(target);
    expect(ray(x, 6.25)).toBeUndefined();
  }

  assembly.dispose();
});

it.each([
  [1, -1],
  [1, 1],
  [0, 1],
  [0, -1],
] as const)(
  'locates socket dividers between adjacent pins on axis %d with opening %d',
  (axis, opening) => {
    const fit = {
      ...body,
      kind: 'socket',
      evidence: 'socket-lip',
      axis,
      pitch: 2,
      opening,
      width: axis === 1 ? 9 : 4,
      height: axis === 1 ? 4 : 9,
      depth: 3,
    };

    const contacts = [2.4, -1.6, 0.4].map((t) => (axis === 1 ? pad(t, 0) : pad(0, t)));
    const socket = { ...part, x: 0, y: 0, fit, pads: contacts };
    const meshes = components({ ...board, parts: [socket] }, false);

    const face = (x: number) => {
      const origin =
        axis === 1 ? new Vector3(x, -opening * 10, 1.5) : new Vector3(opening * 10, -x, 1.5);

      const direction = axis === 1 ? new Vector3(0, opening, 0) : new Vector3(-opening, 0, 0);
      const ray = new Raycaster(origin, direction);
      const hit = ray.intersectObjects(meshes)[0];

      if (!hit) {
        throw new Error('Socket back wall missing');
      }

      return axis === 1 ? -opening * hit.point.y : opening * hit.point.x;
    };

    for (const x of [-0.6, 1.4]) {
      expect(face(x)).toBeGreaterThan(1.8);
    }

    for (const x of [-1.6, 0.4, 2.4]) {
      expect(face(x)).toBeLessThan(0);
    }

    for (const m of meshes) {
      m.dispose();
      m.geometry.dispose();
      m.material.dispose();
    }
  },
);

it('requires a single physical pad even when two lands share a net or appear in different orders', () => {
  const a = pad(6, 6);
  const b = { ...a, id: 'other', number: '2' };
  const single = { ...part, mounted: false, pads: [a] };
  const duplicate = { ...single, footprintId: 'neighbor', pads: [b] };

  for (const parts of [[single, duplicate], [duplicate, single], [{ ...single, pads: [a, b] }]]) {
    expect(pick({ ...board, parts }, a)?.pad).toBeNull();

    expect(
      pick({ ...board, parts }, { ...a, meshRef: 'K8', terminal: true, estimatedPadId: a.id })?.pad,
    ).toBeNull();
  }

  const scene = { ...board, parts: [single] };
  expect(pick(scene, a)?.pad).toBe(a);
  const drilled = { ...scene, mounts: [{ x: 6, y: 6, radius: 0.2 }] };
  expect(pick(drilled, a)?.pad).toBeNull();
  expect(pick(drilled, { x: 6.25, y: 6 })?.pad).toBe(a);
});

it('keeps alternate module lands bare and the antenna lower than the can', () => {
  const fitted = {
    ...part,
    fit: {
      ...body,
      kind: 'module',
      axis: 1,
      evidence: 'castellated-rows',
      width: 18,
      height: 25.5,
      depth: 3.1,
      opening: 1,
      solderIds: ['5.15/5.6'],
    },
  };

  const scene = { ...board, parts: [fitted] };
  const solder = deposits(scene, []);
  expect(solder.map((d) => d.pad.id)).toEqual(['5.15/5.6']);
  expect(sample(fitted, 6, 6)?.z).toBeCloseTo(3.135, 2);
  expect(sample(fitted, 6, -4)?.z).toBeLessThan(1.2);
  const turned = { ...fitted, fit: { ...fitted.fit, axis: 0, width: 25.5, height: 18 } };
  expect(sample(turned, -4, 6)?.z).toBeLessThan(1.2);
  expect(sample(turned, 16, 6)?.z).toBeGreaterThan(3);
  expect(sample(turned, 6, 14.4)?.z).toBeLessThan(1.2);
  const reversed = { ...turned, fit: { ...turned.fit, opening: -1 } };
  expect(sample(reversed, 16, 6)?.z).toBeLessThan(1.2);
  expect(sample(reversed, -4, 6)?.z).toBeGreaterThan(3);
  expect(sample(fitted, 6, 6)?.owner).toEqual({ meshRef: 'K8', terminal: false });
});

it('draws only the bare board of a module whose can is unknown', () => {
  const fit = {
    ...body,
    kind: 'module',
    axis: 1,
    evidence: 'castellated-frame',
    width: 18,
    height: 24,
    pitch: 1.5,
    antenna: 0,
    depth: 0.8,
    opening: 1,
    solderIds: [],
  };

  const bare = { ...part, fit };
  expect(sample(bare, 6, 6)).toMatchObject({ owner: { meshRef: 'K8', terminal: false } });
  expect(sample(bare, 6, 6)?.z).toBeCloseTo(0.835, 2);
  expect(sample(bare, 15.4, 6)).toBeUndefined();
  const canned = { ...part, fit: { ...fit, antenna: 6, depth: 3 } };
  expect(sample(canned, 6, 6)?.z).toBeCloseTo(3.035, 2);
});

it('turns the two metal tabs with a recessed winding', () => {
  const shape = {
    ...body,
    kind: 'inductor',
    evidence: 'recessed-sides',
    width: 10,
    height: 8,
    depth: 4,
  };

  const across = { ...part, fit: shape };
  const upright = { ...part, fit: { ...shape, axis: 1, width: 8, height: 10 } };
  expect(sample(across, 10.8, 6)?.z).toBeGreaterThan(0.5);
  expect(sample(across, 6, 10.8)).toBeUndefined();
  expect(sample(upright, 6, 10.8)?.z).toBeGreaterThan(0.5);
  expect(sample(upright, 10.8, 6)).toBeUndefined();
});

it('places upright pins on their own grid inside an open shroud', () => {
  const pads = [4, 8].flatMap((x) => [4, 6, 8].map((y) => pad(x, y, 3, 0.8)));

  const fitted = {
    ...part,
    pads,
    fit: {
      ...body,
      kind: 'header',
      evidence: 'shrouded-grid',
      pitch: 2,
      width: 7,
      height: 12,
      depth: 7,
    },
  };

  expect(headerPins(fitted)).toHaveLength(6);
  expect(sample(fitted, 6, 6)?.z).toBeLessThan(3);
  expect(sample(fitted, 5, 6)?.z).toBeGreaterThan(4);
  expect(sample(fitted, 5, 6)?.owner).toEqual({ meshRef: 'K8', terminal: false });
  expect(sample(fitted, 9.3, 6)?.z).toBeGreaterThan(6);
});

it('recesses socket contacts at the seating pitch even when the solder lands spread out', () => {
  const pads = [1.555, 10.445].flatMap((x) => [3.46, 6, 8.54].map((y) => pad(x, y, 3.1, 1.6)));

  const fitted = {
    ...part,
    pads,
    fit: {
      ...body,
      kind: 'socket',
      evidence: 'vertical-grid',
      pitch: 2.54,
      rows: 2,
      spacing: 7.62,
      width: 10.16,
      height: 7.74,
      depth: 4,
    },
  };

  const pins = headerPins(fitted);
  expect(pins.map((p) => p.pose.elements[12])).toEqual([2.19, 2.19, 2.19, 9.81, 9.81, 9.81]);
  expect(sample(fitted, 2.19, 6)?.z).toBeCloseTo(3.2);
  expect(sample(fitted, 2.19, 6)?.owner).toEqual({ meshRef: 'K8', terminal: false });
  expect(sample(fitted, 1.555, 6)?.z).toBeGreaterThan(3.95);
  expect(sample(fitted, 2.6, 6)).toBeUndefined();
  const joints = estimatedJoints(fitted);
  expect(joints.length + deposits({ ...board, parts: [fitted] }, joints).length).toBe(6);
});

it('uses the radial profile, leaving corners and blank drill positions clear', () => {
  const fitted = {
    ...part,
    fit: { ...body, kind: 'through', evidence: 'radial-can', width: 8, height: 8, depth: 10 },
  };

  expect(sample(fitted, 6, 6)?.z).toBeGreaterThan(9);
  expect(sample(fitted, 9, 9)).toBeUndefined();
  expect(sample({ ...fitted, mounted: false }, 6, 6)).toBeUndefined();
});

it('keeps the corners around a round drilled case open to a probe', () => {
  const fit = { ...body, kind: 'through', width: 8, height: 8, depth: 5 };

  for (const evidence of ['drilled-fab-round', 'drilled-silk-round']) {
    const fitted = { ...part, fit: { ...fit, evidence } };

    expect(sample(fitted, 6, 6)?.z).toBeCloseTo(5.035, 2);
    expect(sample(fitted, 9.8, 6)?.z).toBeCloseTo(5.035, 2);
    expect(sample(fitted, 9, 9)).toBeUndefined();
  }
});

const tab = (x: number) => ({ ...pad(x, 7), number: 'SH', drill: 0.6 });

it('keeps the dielectric insert behind the two outer jack walls', () => {
  const housing = {
    ...body,
    kind: 'socket',
    evidence: 'modular-jack',
    axis: 1,
    opening: 1,
    width: 16,
    height: 23,
    core: 0,
  };

  const geometry = port(housing, 13.3, part);
  const finish = geometry.getAttribute('surfaceFinish');
  const points = geometry.getAttribute('position');
  let outerPlastic = 0;

  for (let i = 0; i < points.count; i++) {
    if (finish.getY(i) < 0.2) {
      outerPlastic = Math.max(outerPlastic, Math.abs(points.getX(i)));
    }
  }

  expect(outerPlastic).toBeGreaterThan(7.5);
  expect(outerPlastic).toBeLessThan(7.9);
  geometry.dispose();
});

it.each([
  ['type-c-shell', 8.95, 9.17, 3.45],
  ['micro-b-shell', 7.4, 6.1, 2.73],
] as const)(
  'leaves space above and below the recessed tongue in a %s',
  (evidence, width, height, depth) => {
    const fit = { ...body, kind: 'socket', axis: 1, opening: 1, evidence, width, height, depth };
    const geometry = port({ ...fit, core: 0 }, depth, part);
    const contact = geometry.getAttribute('surfaceFinish');
    const colors = geometry.getAttribute('color');
    const xy = geometry.getAttribute('position');
    let gold = 0;

    for (let i = 0; i < xy.count; i++) {
      if (contact.getY(i) > 0.7 && colors.getX(i) - colors.getZ(i) > 0.2) {
        gold++;
      }
    }

    expect(gold).toBeGreaterThan(0);
    const meshes = components({ ...board, parts: [{ ...part, x: 0, y: 0, pads: [], fit }] }, false);

    const depthAt = (z: number) =>
      new Raycaster(new Vector3(0, -10, depth / 2 + z), new Vector3(0, 1, 0)).intersectObjects(
        meshes,
      )[0]?.point.y;

    expect(depthAt(0)).toBeLessThan(-1);
    expect(depthAt(0.82)).toBeGreaterThan(0);
    expect(depthAt(-0.82)).toBeGreaterThan(0);
    geometry.dispose();
  },
);

it('joins the upright retaining tab to the side wall above the bevel', () => {
  const shell = {
    ...part,
    x: 0,
    y: 0,
    pads: [{ ...tab(7.85), y: 0, drill: 1.3 }],
    fit: {
      ...body,
      kind: 'socket',
      evidence: 'type-a-shell',
      width: 15,
      height: 9.5,
      depth: 6.18,
      axis: 1,
      opening: 1,
    },
  };

  const [stamp, post] = components({ ...board, parts: [shell] }, false);

  if (!stamp || !post) {
    throw new Error('Missing stamped metal');
  }

  const top = new Box3().setFromObject(post).max.z;
  const ray = new Raycaster(new Vector3(10, 0, top - 0.1), new Vector3(-1, 0, 0));
  post.material.side = DoubleSide;

  const armEnd = ray.intersectObject(post).at(-1)?.point.x;
  const sideWall = ray.intersectObject(stamp)[0]?.point.x;
  expect(armEnd).toBeLessThan(sideWall ?? -Infinity);
});

it('seats the shield tabs in real bores without making the tab itself probeable', () => {
  const tabs = [tab(1.4), tab(10.6)];

  const shell = {
    ...part,
    pads: tabs,
    fit: {
      ...body,
      kind: 'socket',
      evidence: 'type-c-shell',
      width: 8.94,
      height: 7.35,
      axis: 1,
      opening: 1,
      depth: 3.2,
    },
  };

  const tabsOutside = sample(shell, 10.6, 7);
  expect(tabsOutside?.owner).toEqual({ meshRef: 'K8', terminal: false });
  expect(tabsOutside?.z).toBeLessThan(2);
  expect(sample(shell, 10.6, 6)).toBeUndefined();
  expect(sample({ ...shell, models: ['published'] }, 10.6, 7)).toBeUndefined();
});

const sampleHeight = (
  kind: string,
  width: number,
  height: number,
  evidence = 'fabrication',
  name = 'Lab',
  depth?: number,
) => {
  const fit = {
    ...body,
    kind,
    evidence,
    width,
    height,
    ...(depth === undefined ? {} : { depth }),
  };

  return sample({ ...part, package: name, fit }, 6, 6)?.z ?? -1;
};

it('estimates thickness from supported fabrication geometry and keeps explicit depth', () => {
  expect(sampleHeight('capacitor', 3.2, 1.6)).toBeGreaterThan(1.2);
  expect(sampleHeight('capacitor', 0.6, 0.3)).toBeLessThan(0.45);
  expect(sampleHeight('resistor', 0.6, 0.3)).toBeLessThan(0.32);
  expect(sampleHeight('capacitor', 3.2, 1.6, 'fabrication', 'Lab', 0.42)).toBeCloseTo(0.455, 2);
  expect(sampleHeight('chip', 8, 8, 'perimeter-rows', 'Lab:LQFP-48')).toBeGreaterThan(1.35);
  expect(sampleHeight('chip', 8, 8, 'opposing-rows', 'Lab:LQFP-48')).toBeCloseTo(1.075, 2);
  expect(sampleHeight('switch', 6, 6, 'tactile-frame')).toBeGreaterThan(3);
  expect(sampleHeight('led', 3.5, 3.5, 'paired-array')).toBeGreaterThan(1.4);
});

it('forms round beads with a smooth crown and no square corners', () => {
  const fitted = {
    ...part,
    fit: { ...body, kind: 'through', evidence: 'radial-bead', width: 6, height: 6, depth: 9 },
  };

  expect(sample(fitted, 6, 6)?.z).toBeCloseTo(9.035, 2);
  expect(sample(fitted, 8.8, 8.8)).toBeUndefined();
  expect(sample(fitted, 8.25, 6)?.z).toBeLessThan(8.7);
});

const dimensioned = (name: string, height?: number) =>
  sampleHeight('chip', 3.98, 3, 'opposing-rows', name, height);

it('uses a height in the package name only when both planar dimensions agree', () => {
  const plain = dimensioned('Lab:MSOP-10');
  expect(dimensioned('Lab:MSOP-10_4.00x3x0.72mm_P0.5mm')).toBeCloseTo(0.755);
  expect(dimensioned('Lab:SOIC-10_3x4mm_H1.85mm')).toBeCloseTo(1.885);
  expect(dimensioned('Lab:SOIC-10_3x4mm_H1.85mm', 1.2)).toBeCloseTo(1.235);

  for (const name of [
    'Lab:MSOP-10_4x5x0.72mm',
    'Lab:MSOP-10_4x3x0mm',
    'Lab:MSOP-10_4x3x99mm',
    'Lab:MSOP-10_4x3mm_P0.72mm',
    'Lab:MSOP-10_Pad4x3x0.72mm',
    'Lab:MSOP-10_4x3x0.7mm_4x3x1.1mm',
  ]) {
    expect(dimensioned(name)).toBe(plain);
  }
});

it('uses a descriptive size only for a matching body and reports the estimate', () => {
  const fitted = {
    ...part,
    fit: { ...body, kind: 'inductor', evidence: 'bottom-lands', width: 4.1, height: 3 },
    layout: {
      role: 'unknown',
      dnp: false,
      excludedFromBom: false,
      courtyard: [],
      fabrication: pad(0, 0, 4.1, 3).outline,
      bodySizeMm: { width: 3, height: 4, depth: 0.82 },
    },
  };

  const plain = sampleHeight('inductor', 4.1, 3, 'bottom-lands', 'Lab');

  const example = (width: number, height: number, depth: number) => ({
    ...fitted,
    layout: { ...fitted.layout, bodySizeMm: { width, height, depth } },
  });

  expect(sample(fitted, 6, 6)?.z).toBeCloseTo(0.855, 3);
  expect(inspection(board, fitted, false)).toContain('Estimated height 0.82 mm from footprint');
  expect(sample({ ...fitted, fit: { ...fitted.fit, depth: 1.6 } }, 6, 6)?.z).toBeCloseTo(1.635);

  for (const other of [
    example(3, 5, 0.82),
    example(3.5, 4.1, 0.82),
    example(4, 3, 0),
    example(4, 3, 28),
    { ...fitted, package: 'Lab:Coil_4x3x1.8mm' },
    { ...fitted, layout: { ...fitted.layout, fabrication: [] } },
  ]) {
    expect(sample(other, 6, 6)?.z).toBeCloseTo(plain);
    expect(inspection(board, other, false)).not.toContain('height');
  }
});

it('includes the top actuator in a stated switch height', () => {
  expect(sampleHeight('switch', 4, 5, 'tactile-frame', 'Lab:SW_4x5x6.25mm')).toBeCloseTo(6.285);
});

const lens = (name: string) => sampleHeight('led', 3.5, 3.5, 'four-lands', name);

it('reserves the deep PLCC lens for a matching multi-lead package', () => {
  expect(lens('Lab:LED_PLCC4_3.5x3.5mm')).toBeGreaterThan(1.5);
  expect(lens('Lab:LED_Four')).toBeLessThan(1);
  expect(sampleHeight('led', 0.6, 0.3, 'fabrication', 'Lab:LED_PLCC2')).toBeLessThan(1);
});
