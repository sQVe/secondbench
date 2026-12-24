import {
  BoxGeometry,
  ExtrudeGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Path,
  Shape,
  Vector2,
} from 'three';
import type { BufferGeometry } from 'three';

import type { Pad, Part } from '../../../core/board.ts';
import type { Point } from '../geometry.ts';
import { contains, distance as edgeDistance } from '../lands.ts';
import { local, placement, radians } from '../placement.ts';
import { bodyDepth, elevation, packageBody } from './packages.ts';

type Axis = 'x' | 'y';
type Body = NonNullable<ReturnType<typeof packageBody>>;

interface Hole {
  readonly center: Point;
  readonly radius: number;
}

/** Metal in the edge of a body. It carries the contact of one pad. */
interface Edge {
  readonly part: Part;
  readonly pad: Pad;
  readonly pose: Matrix4;
  readonly finish: keyof typeof finishes;
  /** The same key means the same geometry. */
  readonly key: string;
  readonly geometry: () => BufferGeometry;
}

const finishes = { tin: '#c3c5c2', gold: '#d2ad58' };
const thickness = 0.03;
const minimumRim = 0.2;

const arrayEnds = (part: Part, body: Body): Edge[] => {
  const depth = bodyDepth(body);
  const vertical = body.axis === 1;
  const pitch = body.pitch ?? 1;
  const length = Math.min(pitch, depth) / 2;
  const coverage = 0.52;
  const width = pitch * coverage;
  const size = vertical ? { x: width, y: length } : { x: length, y: width };
  const limit = ((vertical ? body.width : body.height) - width) / 2;

  return part.pads.map((pad) => {
    const place = local(pad, part, radians(part.angle));
    const x = place.x - (body.offsetX ?? 0);
    const y = place.y - body.offset;
    const along = vertical ? x : y;
    const slot = Math.max(-limit, Math.min(limit, along));
    const u = vertical ? slot : (Math.sign(x) * (body.width - length)) / 2;
    const v = vertical ? (Math.sign(y) * (body.height - length)) / 2 : slot;

    const center = new Matrix4().makeTranslation(
      (body.offsetX ?? 0) + u,
      -body.offset - v,
      elevation(body) + depth / 2,
    );

    return {
      part,
      pad,
      pose: placement(part).multiply(center),
      finish: 'tin',
      key: JSON.stringify([size, depth]),
      geometry: () => new BoxGeometry(size.x, size.y, depth),
    };
  });
};

/** Keep the side of a ring that lies within a wall. */
const cut = (ring: readonly Point[], axis: Axis, wall: number, side: number) => {
  const depth = (p: Point) => side * (wall - p[axis]);

  return ring.flatMap((next, index) => {
    const last = ring.at(index - 1) ?? next;
    const from = depth(last);
    const to = depth(next);
    const kept = to >= 0 ? [next] : [];

    if (from >= 0 === to >= 0) {
      return kept;
    }

    const share = from / (from - to);
    const x = last.x + (next.x - last.x) * share;
    const y = last.y + (next.y - last.y) * share;

    return [{ x, y }, ...kept];
  });
};

const spanOf = (ring: readonly Point[], axis: Axis) => {
  const values = ring.map((p) => p[axis]);

  return { low: Math.min(...values), high: Math.max(...values) };
};

const precision = 5;
const rounded = (value: number) => Number(value.toFixed(precision));

/** Name the wall that a land runs out past the furthest, and how far. */
const crossedWall = (body: Body, land: readonly Point[]) => {
  const walls = (['x', 'y'] as const).flatMap((axis) => {
    const middle = axis === 'x' ? (body.offsetX ?? 0) : body.offset;
    const half = (axis === 'x' ? body.width : body.height) / 2;
    const { low, high } = spanOf(land, axis);

    return [
      { axis, side: 1, wall: middle + half, past: high - middle - half },
      { axis, side: -1, wall: middle - half, past: middle - half - low },
    ];
  });

  return { walls, crossed: walls.reduce((a, b) => (b.past > a.past ? b : a)) };
};

/**
 * Return the part of a land that lies on a body, if the land also runs out past the wall. The metal
 * ends before a hole that crosses its border, and goes around a hole within it.
 */
const rimOf = (body: Body, land: readonly Point[], holes: readonly Hole[]) => {
  const { walls, crossed } = crossedWall(body, land);
  const { axis, side } = crossed;
  let rim = land;

  for (const { axis: across, side: toward, wall } of walls) {
    rim = cut(rim, across, wall, toward);
  }

  for (const { center, radius } of holes) {
    if (rim.length > 0 && edgeDistance(center, rim) <= radius) {
      rim = cut(rim, axis, center[axis] + side * radius, -side);
    }
  }

  const shown = (['x', 'y'] as const).map((across) => {
    const { low, high } = spanOf(rim, across);

    return high - low;
  });

  return crossed.past >= minimumRim && Math.min(...shown) >= minimumRim
    ? rim.map((p) => ({ x: rounded(p.x), y: rounded(p.y) }))
    : undefined;
};

const moduleEdge = (part: Part, body: Body, pad: Pad): Edge[] => {
  const angle = radians(part.angle);
  const [land, ...others] = pad.outline.map((ring) => ring.map((p) => local(p, part, angle)));

  const drilled = part.pads
    .filter(({ drill }) => drill > 0)
    .map((hole) => ({ center: local(hole, part, angle), radius: hole.drill / 2 }));

  const rim = land && others.length === 0 ? rimOf(body, land, drilled) : undefined;

  if (!rim) {
    return [];
  }

  const holes = drilled.filter(({ center }) => contains([rim], center));

  const geometry = () => {
    const shape = new Shape(rim.map(({ x, y }) => new Vector2(x, -y)));

    for (const { center, radius } of holes) {
      shape.holes.push(new Path().absarc(center.x, -center.y, radius, 0, Math.PI * 2));
    }

    return new ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  };

  const height = elevation(body) + bodyDepth(body);
  const pose = placement(part).multiply(new Matrix4().makeTranslation(0, 0, height));

  return [{ part, pad, pose, finish: 'gold', key: JSON.stringify([rim, holes]), geometry }];
};

const edgesOf = (part: Part): Edge[] => {
  const body = packageBody(part);

  if (!body || part.models.length > 0) {
    return [];
  }

  if (body.kind === 'array') {
    return arrayEnds(part, body);
  }

  // A board soldered flat carries each land that runs out past its wall on its own rim.
  return part.fit?.type === 'module' && body.kind === 'through'
    ? part.pads
        .filter((pad) => pad.drill === 0 && pad.number !== '')
        .flatMap((pad) => moduleEdge(part, body, pad))
    : [];
};

export const edgeMetal = (
  parts: readonly Part[],
): {
  mesh: InstancedMesh<BufferGeometry, MeshStandardMaterial>;
  parts: Part[];
  pads: Pad[];
}[] => {
  const groups = Map.groupBy(parts.flatMap(edgesOf), ({ finish, key }) => finish + key);

  return Array.from(groups.values(), (edges) => {
    const [first] = edges;

    const material = new MeshStandardMaterial({
      color: finishes[first?.finish ?? 'tin'],
      roughness: 0.35,
      metalness: 0.8,
    });

    const mesh = new InstancedMesh(first?.geometry(), material, edges.length);

    mesh.castShadow = true;
    mesh.receiveShadow = true;
    edges.forEach(({ pose }, index) => mesh.setMatrixAt(index, pose));

    return { mesh, parts: edges.map(({ part }) => part), pads: edges.map(({ pad }) => pad) };
  });
};
