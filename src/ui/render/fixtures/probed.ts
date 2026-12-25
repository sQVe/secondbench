import { Group, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';

import { boardFace } from '../../../core/board.ts';
import type { Board } from '../../../core/board.ts';
import { laminate } from '../board/substrate.ts';
import { pick } from '../geometry.ts';
import type { Point } from '../geometry.ts';
import { hitContact, populate } from '../surface.ts';

/** Bring a probe down to the assembled board at each point and name the pad it lands on. It can lean over. */
export const probed = (
  board: Board,
  back: boolean,
  points: readonly Point[],
  lean?: Point,
): (string | null)[] => {
  const root = new Group();
  const front = populate(board, false, board.back.parts);
  const rear = populate(boardFace(board, true), true, board.parts);
  const slab = new Mesh(laminate(board), new MeshBasicMaterial());
  const height = 20;

  root.add(slab, front.group, rear.group);
  root.rotation.y = back ? Math.PI : 0;
  root.updateMatrixWorld(true);

  const names = points.map(({ x, y }) => {
    const across = back ? -x : x;
    const down = new Vector3(-(lean?.x ?? 0), -(lean?.y ?? 0), -1);
    const from = new Vector3(across, -y, 0).addScaledVector(down, -height);
    const ray = new Raycaster(from, down.normalize());
    const hit = ray.intersectObject(root).at(0);
    const contact = hit ? hitContact(root, hit, board.thickness, back) : null;
    const picked = contact ? pick(boardFace(board, back), contact) : null;

    return picked?.pad?.id ?? null;
  });

  front.dispose();
  rear.dispose();
  slab.geometry.dispose();
  slab.material.dispose();

  return names;
};
