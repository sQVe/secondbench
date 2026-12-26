import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Path,
  Vector2,
} from 'three';

import { boardFace, boardviewPads } from '../../../core/board.ts';
import type { Board, Pad } from '../../../core/board.ts';
import { hasRim, landFaces } from '../lands.ts';
import { diagramInk } from './finish.ts';

type Triangles = ReturnType<typeof landFaces>[number];

const segments = 32;
const opacity = 0.62;

const bore = ({ x, y, drill, slot }: Pad): Pad['outline'] => {
  if (slot) {
    return [slot];
  }

  const circle = new Path().absarc(x, y, drill / 2, 0, 2 * Math.PI, false);

  return [circle.getPoints(segments)];
};

const ringOf = (pad: Pad): Pad =>
  pad.drill > 0 && hasRim(pad) ? { ...pad, outline: [...pad.outline, ...bore(pad)] } : pad;

const geometryOf = (areas: readonly Triangles[]) => {
  const vertices: number[] = [];

  for (const { points, faces } of areas) {
    for (const face of faces) {
      const corners = face.map((index) => points[index] ?? new Vector2());
      const [a = new Vector2(), b = a, c = a] = corners;
      const turn = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

      for (const { x, y } of turn < 0 ? corners.toReversed() : corners) {
        vertices.push(x, y, 0);
      }
    }
  }

  const dimensions = 3;

  return new BufferGeometry().setAttribute(
    'position',
    new Float32BufferAttribute(vertices, dimensions),
  );
};

const padsOn = (face: Board, net: string) =>
  face.parts.flatMap(boardviewPads).filter((pad) => pad.net === net);

/** Light the pads of one net on the realistic board. Each face shows only its own pads. */
export const glow = (
  board: Board,
): {
  group: Group;
  /** Light a net. The drawing in Boardview has its own colors, so it hides this light. */
  show: (net: string, isRealistic: boolean) => void;
  dispose: () => void;
} => {
  const group = new Group();

  // Solder and legs cover most of a pad, so its light goes through them.
  const material = new MeshBasicMaterial({
    color: diagramInk.selected,
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const sides = [false, true].map((back) => {
    const mesh = new Mesh(new BufferGeometry(), material);

    mesh.raycast = () => undefined;

    if (back) {
      mesh.position.z = -board.thickness;
      mesh.scale.z = -1;
    }

    group.add(mesh);

    return { mesh, face: boardFace(board, back) };
  });

  let shown = '';

  group.visible = false;

  return {
    group,
    show(net, isRealistic) {
      group.visible = isRealistic && net !== '';

      if (!group.visible || net === shown) {
        return;
      }

      shown = net;

      for (const { mesh, face } of sides) {
        const areas = padsOn(face, net).flatMap((pad) => landFaces(ringOf(pad)));

        mesh.geometry.dispose();
        mesh.geometry = geometryOf(areas);
      }
    },
    dispose() {
      material.dispose();

      for (const { mesh } of sides) {
        mesh.geometry.dispose();
      }
    },
  };
};
