import { expect, it } from '@effect/vitest';
import { Raycaster, Vector3 } from 'three';

import meter from '../../../../boards/acs37800/board.json';
import boost from '../../../../boards/ap3012k/board.json';
import { boardFace } from '../../../core/board.ts';
import { pick } from '../geometry.ts';
import { stepMeshes, stepContact } from '../parts/step.ts';
import { bareLands, solderMeshes } from './solder.ts';

it('wets every three-lead transistor and diode pad on an imported board', () => {
  const parts = boost.parts.filter((p) => ['Q1', 'Q2', 'D2'].includes(p.reference));
  const board = { ...boost, parts };
  const solder = solderMeshes(board, stepMeshes(board, false));
  const pads = parts.flatMap((p) => p.pads);
  expect(pads).toHaveLength(8);
  expect(solder.reduce((count, m) => count + m.count, 0)).toBe(pads.length);

  for (const pad of pads) {
    const ray = new Raycaster(new Vector3(pad.x, -pad.y, 2), new Vector3(0, 0, -1));
    expect(ray.intersectObjects(solder)[0]?.point.z).toBeGreaterThan(0.1);
  }
});

it('still forms solder on known package families with unreviewed model revisions', () => {
  const parts = boost.parts.filter((p) => ['Q1', 'D2'].includes(p.reference));

  const entries = Object.entries(boost.meshes).map(
    ([id, m]) => [id, { ...m, terminalFinish: '' }] as const,
  );

  const meshes = Object.fromEntries(entries);

  const board = { ...boost, parts, meshes };
  const solder = solderMeshes(board, stepMeshes(board, false));
  expect(solder.reduce((count, m) => count + m.count, 0)).toBe(5);
});

it('gives exposed jumpers a reflective surface without bridging gaps or covering drills', () => {
  const board = boardFace(boost, true);
  const lands = bareLands(board);
  const jumper = board.parts.find((p) => p.reference === 'JP2');
  const header = board.parts.find((p) => p.reference === 'J3');

  if (!jumper || !header) {
    throw new Error('Missing jumper or header');
  }

  const at = (x: number, y: number) =>
    new Raycaster(new Vector3(x, -y, 1), new Vector3(0, 0, -1)).intersectObjects(lands)[0];

  expect(lands[0]?.material.metalness).toBeGreaterThan(0.7);

  for (const pad of jumper.pads) {
    expect(at(pad.x, pad.y)?.point.z).toBeGreaterThan(0);
  }

  expect(at(jumper.x + 0.52, jumper.y)).toBeUndefined();

  for (const pad of header.pads) {
    expect(at(pad.x, pad.y)).toBeUndefined();
  }
});

const ray = (x: number, y: number) => new Raycaster(new Vector3(x, -y, 5), new Vector3(0, 0, -1));

it('matches every inferred lead, solder joint and probe to the original pad', () => {
  const part = meter.parts.find((candidate) => candidate.reference === 'U1');

  if (!part) {
    throw new Error('Missing power meter IC');
  }

  const board = { ...meter, parts: [part] };
  const models = stepMeshes(board, false);
  const solder = solderMeshes(board, models);
  expect(part.estimatedTerminals).toHaveLength(16);
  expect(solder.reduce((sum, m) => sum + m.count, 0)).toBe(16);

  for (const pad of part.pads) {
    const { x, y } = pad;
    const hit = ray(x, y).intersectObjects(models)[0];

    if (!hit) {
      throw new Error('Missing STEP lead');
    }

    const owner = stepContact(hit, hit.point.z);
    expect(owner?.estimatedPadId).toBe(pad.id);
    expect(pick(board, { x, y, ...owner })?.pad?.id).toBe(pad.id);
    expect(pick(board, { x, y, ...owner, estimatedPadId: 'mismatch' })?.pad).toBeNull();
    const joint = ray(x, y).intersectObjects(solder)[0];
    expect(joint?.point.z).toBeGreaterThan(hit.point.z);
  }

  const body = ray(part.x, part.y).intersectObjects(models)[0];

  if (!body) {
    throw new Error('Missing body');
  }

  const surface = stepContact(body, body.point.z);
  expect(surface?.terminal).toBe(false);
  expect(pick(board, { x: part.x, y: part.y, ...surface })).toEqual({ part, pad: null });
  expect(pick(board, { x: part.x, y: part.y })).toBeNull();
});

it('keeps matched feet on otherwise leadless packages', () => {
  const source = meter.parts.find((part) => part.reference === 'U1');

  if (!source) {
    throw new Error('Missing fixture');
  }

  const part = { ...source, package: 'Vendor:QFN-16_7x10mm' };
  const board = { ...meter, parts: [part] };
  const solder = solderMeshes(board, stepMeshes(board, false));
  expect(solder.reduce((count, m) => count + m.count, 0)).toBe(part.pads.length);
});
