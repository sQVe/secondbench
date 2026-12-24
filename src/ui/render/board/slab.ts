import type { Shape } from 'three';
import { Box2, BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from 'three';

import type { Board } from '../../../core/board.ts';

type Level = readonly [height: number, inset: number];

interface Rim {
  profile: readonly Level[];
  rounded: (shape: Shape) => Shape;
  offset: (point: Vector2) => Vector2 | undefined;
}

const segments = 24;
const tile = 8;
const triangle = 3;
const quad = 6;
const shade = 0.32;

const at = <T>(values: T[], i: number | undefined): T => {
  const entry = i === undefined ? undefined : values[i];

  if (entry === undefined) {
    throw new Error('Invalid board triangle');
  }

  return entry;
};

const clean = (ring: Vector2[]) => {
  const rounded = ring.map((p) => p.set(Math.fround(p.x), Math.fround(p.y)));

  return rounded.filter((p, i) => !p.equals(at(rounded, (i + 1) % rounded.length)));
};

const patch = (border: Vector2[], holes: Vector2[][]) => {
  const faces = ShapeUtils.triangulateShape(border, holes);

  return { faces, points: border.concat(holes.flat()) };
};

const rectangle = ({ min, max }: Box2) => [
  min,
  new Vector2(max.x, min.y),
  max,
  new Vector2(min.x, max.y),
];

// Removing each detailed bore from a single large polygon makes triangulation
// quadratic. A disjoint rectangle can be filled separately, with the exact hole.
const patches = (boundary: Vector2[], holes: Vector2[][]) => {
  const minimumPoints = 16_000;
  const minimumHoles = 128;
  const margin = 0.001;

  if (holes.length < minimumHoles || holes.reduce((sum, h) => sum + h.length, 0) < minimumPoints) {
    return [patch(boundary, holes)];
  }

  const border = boundary.map((p, i) =>
    new Box2().setFromPoints([p, at(boundary, (i + 1) % boundary.length)]),
  );

  const boxes = holes.map((h) => new Box2().setFromPoints(h).expandByScalar(margin));
  const islands = [];
  const remaining = [];

  for (const [i, h] of holes.entries()) {
    const box = at(boxes, i);
    const overlaps = boxes.some((other) => other !== box && box.intersectsBox(other));

    if (overlaps || border.some((edge) => box.intersectsBox(edge))) {
      remaining.push(h);
    } else {
      const loop = rectangle(box);

      islands.push(patch(loop, [h]));
      remaining.push(loop);
    }
  }

  return [patch(boundary, remaining), ...islands];
};

const prepare = (
  shape: Shape,
  profile: readonly Level[],
  offset: (p: Vector2) => Vector2 | undefined,
) => {
  const steps = profile.length - 1;
  const inset = profile[0]?.[1] ?? 0;
  const rings = shape.extractPoints(segments);
  const boundary = clean(rings.shape);
  const holes = rings.holes.map(clean);

  if (!ShapeUtils.isClockWise(boundary)) {
    boundary.reverse();
  }

  for (const loop of holes) {
    if (ShapeUtils.isClockWise(loop)) {
      loop.reverse();
    }
  }

  const capEdge = boundary.map((p) => {
    const delta = offset(p);
    const q = delta ? p.clone().addScaledVector(delta, inset) : p;

    return q.set(Math.fround(q.x), Math.fround(q.y));
  });

  const pieces = patches(capEdge, holes);
  const triangles = pieces.reduce((sum, p) => sum + p.faces.length, 0);
  const inner = holes.reduce((sum, h) => sum + h.length, 0);
  const count = quad * (triangles + boundary.length * steps + inner);

  return { pieces, boundary, holes, count, profile, capEdge };
};

// A hole crossing the inset can disappear from the triangulation with all the
// remaining triangles still facing outwards. Check the area before using the rim.
const intact = ({ capEdge, pieces, holes }: ReturnType<typeof prepare>) => {
  const area = -ShapeUtils.area(capEdge) - holes.reduce((sum, h) => sum + ShapeUtils.area(h), 0);
  let twice = 0;

  for (const { points, faces } of pieces) {
    for (const [i, j, k] of faces) {
      const a = at(points, i);
      const b = at(points, j);
      const c = at(points, k);
      const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

      if (cross <= 0) {
        return false;
      }

      twice += cross;
    }
  }

  const tolerance = 0.000001;

  return area > 0 && Math.abs(area - twice / 2) < tolerance;
};

const cap = (data: ReturnType<typeof prepare>, visible: boolean, write: (p: Vector2) => void) => {
  for (const { faces, points } of data.pieces) {
    for (const [a, b, c] of faces) {
      const first = visible ? a : c;
      const last = visible ? c : a;

      write(at(points, first));
      write(at(points, b));
      write(at(points, last));
    }
  }
};

const walls = (
  loop: Vector2[],
  profile: readonly Level[],
  write: (p: Vector2, level: Level, along: 'x' | 'y') => void,
) => {
  let a = loop.at(-1);

  if (!a) {
    return;
  }

  for (const b of loop) {
    const axis = Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? 'x' : 'y';
    let low = profile[0];

    for (let i = 1; i < profile.length; i++) {
      const high = profile[i];

      if (low && high) {
        write(a, low, axis);
        write(a, high, axis);
        write(b, low, axis);
        write(a, high, axis);
        write(b, high, axis);
        write(b, low, axis);
      }

      low = high;
    }

    a = b;
  }
};

// Each drill needs one straight wall. Only the outside perimeter follows the rolled rim.
export const slab = (board: Board, shapes: Shape[], rim?: Rim): BufferGeometry => {
  const straight: Level[] = [
    [0, 0],
    [board.thickness, 0],
  ];

  const offset = (point: Vector2) => rim?.offset(point);

  const parts = shapes.map((shape) => {
    if (rim) {
      const rolled = prepare(rim.rounded(shape), rim.profile, offset);

      if (intact(rolled)) {
        return rolled;
      }
    }

    return prepare(shape, straight, offset);
  });

  const count = parts.reduce((sum, p) => sum + p.count, 0);
  const geometry = new BufferGeometry();
  const position = new BufferAttribute(new Float32Array(count * triangle), triangle);
  const uv = new BufferAttribute(new Float32Array(count * 2), 2);
  const color = new BufferAttribute(new Float32Array(count * triangle).fill(1), triangle);

  let i = 0;

  const write = (p: Vector2, [z, inset]: Level, along?: 'x' | 'y') => {
    const delta = inset ? offset(p) : undefined;
    const x = p.x + (delta?.x ?? 0) * inset;
    const y = p.y + (delta?.y ?? 0) * inset;

    position.setXYZ(i, x, y, z - board.thickness);

    if (along) {
      uv.setXY(i, p[along] / tile, z / board.thickness);
    } else {
      uv.setXY(i, x / board.width, 1 + y / board.height);
    }

    i++;
  };

  const bore = (p: Vector2, level: Level, along: 'x' | 'y') => {
    color.setXYZ(i, shade, shade, shade);
    write(p, level, along);
  };

  for (const part of parts) {
    const start = i;

    cap(part, false, (p) => {
      write(p, [0, 0]);
    });

    cap(part, true, (p) => {
      write(p, [board.thickness, 0]);
    });

    geometry.addGroup(start, i - start, 0);
    const sides = i;

    walls(part.boundary, part.profile, write);

    for (const hole of part.holes) {
      walls(hole, straight, bore);
    }

    geometry.addGroup(sides, i - sides, 1);
  }

  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', uv);
  geometry.setAttribute('color', color);
  geometry.computeVertexNormals();

  return geometry;
};
