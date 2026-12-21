import { expect, it } from '@effect/vitest';
import { Raycaster, Vector3 } from 'three';

import boost from '../../../boards/ap3012k/board.json';
import { boardFace } from '../../core/board.ts';
import { bareLands, solderMeshes } from './solder.ts';
import { stepMeshes } from './step.ts';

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
