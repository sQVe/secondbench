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
import type { Point } from '../geometry.ts';
import { contains, distance, hasRim, landFaces, triangulate } from '../lands.ts';
import { diagramInk } from './finish.ts';

type Triangles = ReturnType<typeof landFaces>[number];

type Rings = Board['outline'];

interface Bore {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly slot?: Rings[number] | undefined;
}

const segments = 32;
const padOpacity = 0.72;
const copperOpacity = 0.7;

const boreRing = ({ x, y, radius, slot }: Bore): Rings[number] =>
  slot ?? new Path().absarc(x, y, radius, 0, 2 * Math.PI, false).getPoints(segments);

const ringOf = (pad: Pad): Pad => {
  if (pad.drill === 0 || !hasRim(pad)) {
    return pad;
  }

  return { ...pad, outline: [...pad.outline, boreRing({ ...pad, radius: pad.drill / 2 })] };
};

const side = (a: Point, b: Point, p: Point) =>
  (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

const overlaps = (a: number, b: number, c: number, d: number) =>
  Math.max(a, b) >= Math.min(c, d) && Math.max(c, d) >= Math.min(a, b);

const crossesSlot = (ring: Rings[number], slot: Rings[number]) =>
  ring.some((a, i) => {
    const b = ring.at(i - 1) ?? a;

    if (contains([slot], a)) {
      return true;
    }

    return slot.some((c, j) => {
      const d = slot.at(j - 1) ?? c;

      if (!overlaps(a.x, b.x, c.x, d.x) || !overlaps(a.y, b.y, c.y, d.y)) {
        return false;
      }

      return side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
    });
  });

const isInside = (rings: Rings, bore: Bore) => {
  if (!contains(rings, bore)) {
    return false;
  }

  const { slot } = bore;

  if (slot) {
    return (
      slot.every((point) => contains(rings, point)) &&
      !rings.some((ring) => crossesSlot(ring, slot))
    );
  }

  return rings.every((ring) => distance(bore, ring) > bore.radius);
};

const upward = (ring: Rings[number]) => ring.map(({ x, y }) => new Vector2(x, -y));

const copperFaces = (rings: Rings, mounts: Board['mounts']): readonly Triangles[] => {
  const [outline, ...gaps] = rings;

  if (!outline) {
    return [];
  }

  const bores = mounts.filter((mount) => isInside(rings, mount)).map(boreRing);

  return [triangulate({ shape: upward(outline), holes: [...gaps, ...bores].map(upward) })];
};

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
  const drills = board.milling ? [] : board.mounts;

  // Parts cover the copper under them. Solder and legs cover most of a pad, so its light goes through.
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
        const areas = copperOn(face, net).flatMap((rings) => copperFaces(rings, drills));
        const lands = padsOn(face, net).flatMap((pad) => landFaces(ringOf(pad)));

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
