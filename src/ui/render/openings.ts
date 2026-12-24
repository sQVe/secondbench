import { ExtrudeGeometry, Shape, Vector2 } from 'three';
import type { BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Part } from '../../core/board.ts';
import type { Point } from './geometry.ts';

interface Case {
  readonly width: number;
  readonly height: number;
  readonly offset: number;
  readonly offsetX?: number;
  readonly evidence?: string;
  readonly openings?: NonNullable<Part['fit']>['openings'];
}

type Opening = NonNullable<Case['openings']>[number];

const seamTolerance = 1e-9;

const between = (value: number, start: number, size: number) =>
  value > start - seamTolerance && value < start + size + seamTolerance;

const holds = (o: Opening, { x, y }: Point) =>
  between(x, o.x, o.width) && between(y, o.y, o.height);

const atOpening = (body: Case, point: Point): boolean =>
  body.openings?.some((o) => holds(o, point)) === true;

const round = (body: Case) => body.evidence?.endsWith('-round') === true;

const pairs = (values: readonly number[]) =>
  values.slice(1).map((value, i): [number, number] => [values[i] ?? value, value]);

/** Tell whether a case stands over a point. The point is in the coordinates of the part. */
export const underCase = (body: Case, point: Point): boolean => {
  const x = Math.abs(point.x - (body.offsetX ?? 0));
  const y = Math.abs(point.y - body.offset);

  if (y > body.height / 2 + seamTolerance || x > body.width / 2 + seamTolerance) {
    return false;
  }

  const outside = round(body) && Math.hypot(x / body.width, y / body.height) > 1 / 2;

  return !outside && !atOpening(body, point);
};

const edges = (low: number, size: number, cuts: readonly number[]) => {
  const inside = cuts.filter((cut) => cut > low && cut < low + size);

  return [...new Set([low, ...inside, low + size])].toSorted((a, b) => a - b);
};

const slices = 48;

const strip = (sides: readonly [number, number], ends: readonly Point[], depth: number) => {
  // Each end gives the reach of the wall at its height.
  const across = ends.map(({ x, y }) => ({
    left: Math.max(sides[0], -x),
    right: Math.min(sides[1], x),
    y: -y,
  }));

  if (across.some(({ left, right }) => left > right)) {
    return [];
  }

  const lefts = across.map(({ left, y }) => new Vector2(left, y));
  const rights = across.toReversed().map(({ right, y }) => new Vector2(right, y));
  const shape = new Shape([...lefts, ...rights]);

  return [new ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2)];
};

const reach = (body: Case, y: number) =>
  round(body)
    ? (body.width / 2) * Math.sqrt(Math.max(0, 1 - (2 * y) ** 2 / body.height ** 2))
    : body.width / 2;

/** Build a case from strips around its openings, or return null if it has none. */
export const openCase = (body: Case, depth: number): BufferGeometry | null => {
  const { openings = [], width, height, offset, offsetX = 0 } = body;

  if (openings.length === 0) {
    return null;
  }

  const cuts = openings.flatMap((o) => [o.y - offset, o.y + o.height - offset]);
  const curve = Array.from({ length: slices }, (_, i) => height * ((i + 1) / slices - 1 / 2));
  const levels = round(body) ? [...cuts, ...curve] : cuts;
  const rows = edges(-height / 2, height, levels);

  const strips = pairs(rows).flatMap(([top, bottom]) => {
    const y = (top + bottom) / 2 + offset;
    const beside = openings.filter((o) => between(y, o.y, o.height));
    const sides = beside.flatMap((o) => [o.x - offsetX, o.x + o.width - offsetX]);
    const ends = [top, bottom].map((at) => ({ x: reach(body, at), y: at }));

    const columns = edges(-width / 2, width, sides);

    return pairs(columns)
      .filter(([left, right]) => !atOpening(body, { x: (left + right) / 2 + offsetX, y }))
      .flatMap((column) => strip(column, ends, depth));
  });

  return strips.length > 0 ? mergeGeometries(strips) : null;
};
