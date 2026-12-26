import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Path,
  Vector2,
} from 'three';

import { boardFace, boardviewPads, copperAreas } from '../../../core/board.ts';
import type { Board, Pad } from '../../../core/board.ts';
import { hasRim, landFaces, triangulate } from '../lands.ts';
import { diagramInk } from './finish.ts';

type Triangles = ReturnType<typeof landFaces>[number];

type Rings = Board['outline'];

const segments = 32;
const padOpacity = 0.72;
const copperOpacity = 0.7;

const padFaces = (pad: Pad): readonly Triangles[] => {
  if (pad.drill === 0) {
    return landFaces(pad);
  }

  // At an open edge the imported copper already follows the cut. A solid overlay would bridge it.
  if (!hasRim(pad)) {
    return [];
  }

  const hole =
    pad.slot ??
    new Path().absarc(pad.x, pad.y, pad.drill / 2, 0, 2 * Math.PI, false).getPoints(segments);

  return landFaces({ ...pad, outline: [...pad.outline, hole] });
};

const upward = (ring: Rings[number]) => ring.map(({ x, y }) => new Vector2(x, -y));

const copperFaces = (rings: Rings): readonly Triangles[] => {
  const [outline, ...gaps] = rings;

  if (!outline) {
    return [];
  }

  return [triangulate({ shape: upward(outline), holes: gaps.map(upward) })];
};

/** Boardview clips the drills against the board itself with the depth buffer. */
export const diagramFaces = (paths: readonly string[]): readonly Triangles[] =>
  copperAreas(paths).flatMap((rings) => copperFaces(rings, []));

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

const copperOn = (face: Board, net: string) =>
  face.nets.filter((item) => item.net === net).flatMap((item) => copperAreas(item.copper));

const lightMaterial = (opacity: number, depthTest: boolean) =>
  new MeshBasicMaterial({
    color: diagramInk.selected,
    transparent: true,
    opacity,
    depthTest,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: depthTest,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });

const fill = (mesh: Mesh, areas: readonly Triangles[]) => {
  mesh.geometry.dispose();
  mesh.geometry = geometryOf(areas);
};

/** Light the copper of one net on the realistic board. Each face shows only its own copper. */
export const glow = (
  board: Board,
): {
  group: Group;
  /** Light a net. The drawing in Boardview has its own colors, so it hides this light. */
  show: (net: string, isRealistic: boolean) => void;
  dispose: () => void;
} => {
  const group = new Group();

  // Parts cover the copper under them. Solder and legs cover most of a pad, so its light goes through.
  // The two layers deliberately add up on bare pads so contact points stand out from tracks.
  const copperLight = lightMaterial(copperOpacity, true);
  const padLight = lightMaterial(padOpacity, false);

  const sides = [false, true].map((back) => {
    const face = boardFace(board, back);
    const copper = new Mesh(new BufferGeometry(), copperLight);
    const pads = new Mesh(new BufferGeometry(), padLight);

    for (const mesh of [copper, pads]) {
      mesh.raycast = () => undefined;

      if (back) {
        mesh.position.z = -board.thickness;
        mesh.scale.z = -1;
      }

      group.add(mesh);
    }

    return { face, copper, pads };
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

      // A failure on the second face must not leave the first face visible or cached.
      group.visible = false;
      shown = '';

      for (const { face, copper, pads } of sides) {
        const areas = copperOn(face, net).flatMap(copperFaces);
        const lands = padsOn(face, net).flatMap(padFaces);

        fill(copper, areas);
        fill(pads, lands);
      }

      shown = net;
      group.visible = true;
    },
    dispose() {
      copperLight.dispose();
      padLight.dispose();

      for (const { copper, pads } of sides) {
        copper.geometry.dispose();
        pads.geometry.dispose();
      }
    },
  };
};
