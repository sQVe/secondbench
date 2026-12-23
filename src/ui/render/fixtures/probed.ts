import { Group, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';

import { boardFace } from '../../../core/board.ts';
import type { Board } from '../../../core/board.ts';
import { pick } from '../geometry.ts';
import type { Point } from '../geometry.ts';
import { laminate } from '../substrate.ts';
import { hitContact, populate } from '../surface.ts';

/** Lower a probe onto the assembled board at each point and name the pad it lands on. */
export const probed = (
  board: Board,
  back: boolean,
  points: readonly Point[],
): (string | null)[] => {
  const root = new Group();
  const front = populate(board, false);
  const rear = populate(boardFace(board, true), true);
  const slab = new Mesh(laminate(board), new MeshBasicMaterial());
  const height = 20;

  root.add(slab, front.group, rear.group);
  root.rotation.y = back ? Math.PI : 0;
  root.updateMatrixWorld(true);

  const names = points.map(({ x, y }) => {
    const across = back ? -x : x;
    const from = new Vector3(across, -y, height);
    const ray = new Raycaster(from, new Vector3(0, 0, -1));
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
