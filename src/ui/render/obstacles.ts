import { surfacePads } from '../../core/board.ts';
import type { Pad, Part } from '../../core/board.ts';
import type { Point } from './geometry.ts';
import { contains } from './lands.ts';
import { underCase } from './openings.ts';
import { packageBody, roomBeneath, seated } from './parts/packages.ts';
import { local, radians, rotate } from './placement.ts';

interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** A pad, or the case of a part, that a strip must stay clear of. */
export interface Obstacle {
  readonly source: Pad | Part;
  readonly box: Box;
  readonly edges: () => readonly (readonly Point[])[];
  readonly holds: (point: Point) => boolean;
}

/** A straight strip from a point on the board. The direction has a length of one. */
export interface Strip {
  readonly from: Point;
  readonly along: Point;
  readonly reach: number;
  readonly width: number;
}

const around = (points: readonly Point[]): Box => {
  const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };

  for (const { x, y } of points) {
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x);
    box.top = Math.min(box.top, y);
    box.bottom = Math.max(box.bottom, y);
  }

  return box;
};

const sides = 48;

const circle = ({ x, y }: Point, width: number, height: number) =>
  Array.from({ length: sides }, (_, i) => {
    const angle = (2 * Math.PI * i) / sides;

    return { x: x + (width / 2) * Math.cos(angle), y: y + (height / 2) * Math.sin(angle) };
  });

export const padObstacle = (pad: Pad): Obstacle => {
  const radius = pad.drill / 2;

  const corners = [
    { x: pad.x - radius, y: pad.y - radius },
    { x: pad.x + radius, y: pad.y + radius },
  ];

  return {
    source: pad,
    box: around([...pad.outline.flat(), ...corners]),
    edges: () => [...pad.outline, ...(radius > 0 ? [circle(pad, pad.drill, pad.drill)] : [])],
    holds: (point) =>
      Math.hypot(point.x - pad.x, point.y - pad.y) < radius || contains(pad.outline, point),
  };
};

const rectangle = (x: number, y: number, width: number, height: number) => [
  { x, y },
  { x: x + width, y },
  { x: x + width, y: y + height },
  { x, y: y + height },
];

const bodyObstacle = (part: Part): Obstacle | undefined => {
  const body = packageBody(part);

  if (!body || roomBeneath(body)) {
    return undefined;
  }

  const angle = radians(part.angle);
  const { width, height, offset, offsetX = 0, openings = [] } = body;

  const place = (point: Point) => {
    const turned = rotate(point, -angle);

    return { x: part.x + turned.x, y: part.y + turned.y };
  };

  const block = rectangle(offsetX - width / 2, offset - height / 2, width, height);

  const wall =
    body.evidence?.endsWith('-round') === true
      ? circle({ x: offsetX, y: offset }, width, height)
      : block;

  return {
    source: part,
    box: around(block.map(place)),
    edges: () =>
      [wall, ...openings.map((o) => rectangle(o.x, o.y, o.width, o.height))].map((ring) =>
        ring.map(place),
      ),
    holds: (point) => underCase(body, local(point, part, angle)),
  };
};

/** List the pads and the cases of parts that lie flat on one face. */
export const obstaclesOf = (parts: readonly Part[]): Obstacle[] =>
  parts.flatMap((part) => {
    const pads = surfacePads(part).map(padObstacle);
    const seat = seated(part);
    const bodies = [bodyObstacle(part), seat && bodyObstacle(seat)];

    return [...pads, ...bodies.filter((body) => body !== undefined)];
  });

const cornersOf = ({ from, along, reach, width }: Strip) =>
  [0, reach].flatMap((step) =>
    [-1, 1].map((side) => ({
      x: from.x + along.x * step - (along.y * side * width) / 2,
      y: from.y + along.y * step + (along.x * side * width) / 2,
    })),
  );

/** Tell whether a line between two points passes through a strip. */
const enters = ({ from, along, reach, width }: Strip, start: Point, end: Point) => {
  const across = { x: -along.y, y: along.x };
  let entry = 0;
  let exit = 1;

  for (const [axis, low, high] of [
    [along, 0, reach],
    [across, -width / 2, width / 2],
  ] as const) {
    const first = (start.x - from.x) * axis.x + (start.y - from.y) * axis.y;
    const last = (end.x - from.x) * axis.x + (end.y - from.y) * axis.y;
    const bounds = [(low - first) / (last - first), (high - first) / (last - first)];

    if (first === last) {
      if (first < low || first > high) {
        return false;
      }
    } else {
      entry = Math.max(entry, Math.min(...bounds));
      exit = Math.min(exit, Math.max(...bounds));
    }
  }

  return entry <= exit;
};

const apart = (a: Box, b: Box) =>
  Math.max(a.left, b.left) > Math.min(a.right, b.right) ||
  Math.max(a.top, b.top) > Math.min(a.bottom, b.bottom);

const meets = (strip: Strip, corners: readonly Point[], obstacle: Obstacle) =>
  corners.some(obstacle.holds) ||
  obstacle
    .edges()
    .some((ring) => ring.some((point, index) => enters(strip, ring.at(index - 1) ?? point, point)));

/**
 * Keep the strips that touch no obstacle except their own sources. Both lists go from left to right
 * once, so only the obstacles beside a strip are compared with it.
 */
export const clearOf = <Item extends { strip: Strip; own: ReadonlySet<Pad | Part> }>(
  items: readonly Item[],
  obstacles: readonly Obstacle[],
): ReadonlySet<Item> => {
  const waiting = obstacles.toSorted((a, b) => b.box.left - a.box.left);
  const clear = new Set<Item>();
  let near: Obstacle[] = [];

  const placed = items
    .map((item) => {
      const corners = cornersOf(item.strip);

      return { item, corners, box: around(corners) };
    })
    .toSorted((a, b) => a.box.left - b.box.left);

  for (const { item, corners, box } of placed) {
    let next = waiting.at(-1);

    while (next && next.box.left <= box.right) {
      near.push(next);
      waiting.pop();
      next = waiting.at(-1);
    }

    near = near.filter((obstacle) => obstacle.box.right >= box.left);

    const beside = near.filter(
      (obstacle) => !apart(obstacle.box, box) && !item.own.has(obstacle.source),
    );

    if (!beside.some((obstacle) => meets(item.strip, corners, obstacle))) {
      clear.add(item);
    }
  }

  return clear;
};
