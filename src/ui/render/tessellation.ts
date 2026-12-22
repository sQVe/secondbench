import { BufferGeometry, Float32BufferAttribute, ShapeGeometry, Vector2 } from 'three';
import type { Shape } from 'three';

const dimensions = 3;
const verticesPerFace = 3;
const midpoint = 0.5;

// Match Three's mergeVertices buckets for coplanar positions, including negative coordinates.
const bucket = (coordinate: number) => {
  const unitsPerMm = 10_000;

  return Math.trunc(coordinate * unitsPerMm + midpoint);
};

const vertexIndex = (vertices: number[]) => {
  const columns = new Map<number, Map<number, number>>();

  return (point: Vector2) => {
    const x = Math.fround(point.x);
    const y = Math.fround(point.y);
    const u = bucket(x);
    const v = bucket(y);
    let column = columns.get(u);

    if (!column) {
      column = new Map();
      columns.set(u, column);
    }

    let index = column.get(v);

    if (index === undefined) {
      index = vertices.length / dimensions;
      vertices.push(x, y, 0);
      column.set(v, index);
    }

    return index;
  };
};

// Split only the longest edge per pass. Intermediate triangles need neither normals nor UVs.
export const tessellate = (
  shape: Shape | Shape[],
  pitch: number,
  passes: number,
): BufferGeometry => {
  const flat = new ShapeGeometry(shape).toNonIndexed().getAttribute('position');
  const point = (i: number) => new Vector2(flat.getX(i), flat.getY(i));
  const vertices: number[] = [];
  const faces: number[] = [];
  const index = vertexIndex(vertices);
  const limit = pitch * pitch;

  const split = (a: Vector2, b: Vector2, c: Vector2, remaining: number): void => {
    const ab = a.distanceToSquared(b);
    const bc = b.distanceToSquared(c);
    const ca = c.distanceToSquared(a);
    const longest = Math.max(ab, bc, ca);

    if (remaining <= 0 || longest <= limit) {
      faces.push(index(a), index(b), index(c));

      return;
    }

    const next = remaining - 1;
    const middle = new Vector2();

    if (longest === ab) {
      middle.lerpVectors(a, b, midpoint);
      split(a, middle, c, next);
      split(middle, b, c, next);
    } else if (longest === bc) {
      middle.lerpVectors(b, c, midpoint);
      split(a, b, middle, next);
      split(middle, c, a, next);
    } else {
      middle.lerpVectors(a, c, midpoint);
      split(a, b, middle, next);
      split(middle, b, c, next);
    }
  };

  for (let i = 0; i < flat.count; i += verticesPerFace) {
    split(point(i), point(i + 1), point(i + 2), passes);
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute('position', new Float32BufferAttribute(vertices, dimensions));
  geometry.setIndex(faces);

  return geometry;
};
