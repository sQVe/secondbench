import { expect, it } from '@effect/vitest';
import { Group, Vector3 } from 'three';

import board from '../../../boards/gm702b/board.json';
import examples from '../../../boards/gm702b/examples.json';
import { boardFace } from '../../core/board.ts';
import { cameras } from './cameras.ts';
import { pick, estimatedJoints } from './geometry.ts';
import { turnBoard } from './surface.ts';

it('turns the same plated contact about the inspection center and returns without drift', () => {
  const root = new Group();
  const rig = cameras();
  const { x, y, padId } = examples.ring;
  const size = { width: 800, height: 600 };
  const view = { x: 400 - x * 120, y: 300 - y * 120, scale: 120 };

  for (const back of [false, true, false]) {
    const angle = back ? Math.PI : 0;
    const camera = turnBoard(root, view, size.width, board, angle);
    rig.frame(camera, size, { tilt: 0, turn: 0 });
    const elevation = back ? -board.thickness : 0;
    const contact = new Vector3(x, -y, elevation);
    const screen = rig.project(root.localToWorld(contact));
    expect(screen.x).toBeCloseTo(400);
    expect(screen.y).toBeCloseTo(300);
    const neighbor = new Vector3(x + 1, -y, elevation);
    const offset = back ? -120 : 120;
    expect(rig.project(root.localToWorld(neighbor)).x).toBeCloseTo(400 + offset);
    const face = boardFace(board, back);
    expect(pick(face, { x, y })?.pad?.id).toBe(padId);
  }
});

it('limits components and probe targets to their mounting face', () => {
  const rear = boardFace(board, true);
  expect(pick(rear, examples.endCap)?.pad).toBeNull();
  const part = board.parts.find((candidate) => candidate.reference === examples.socket.reference);

  if (!part) {
    throw new Error('Missing fixture');
  }

  const fixture = {
    ...board,
    parts: [{ ...part, mounted: false }],
    back: { ...board.back, parts: [{ ...part, mounted: true }] },
  };

  expect(estimatedJoints(fixture.parts[0] ?? part)).toHaveLength(0);
  expect(pick(boardFace(fixture, true), examples.socket)?.part?.reference).toBe(part.reference);
  expect(pick(fixture, examples.socket)?.part).toBeNull();
});
