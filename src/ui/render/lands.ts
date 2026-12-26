import { Path, Shape, ShapePath, ShapeUtils, Vector2 } from 'three';

import { exposedRings } from '../../core/board.ts';
import type { Board, Pad, Part } from '../../core/board.ts';
import type { Point } from './geometry.ts';

/** Tell whether the number of a pad names a shield or a mounting tab instead of a contact. */
export const holdsPart = (pad: Pad, part?: Part): boolean => {
  // An encoder numbers the contacts of its push switch S1 and S2.
  const isSwitch = (part?.fit?.type ?? part?.fit?.kind) === 'switch';

  return isSwitch
    ? /^(?:0|CH\d*|SH(?:IELD)?\d*|MP\d*|TAB\d*)$/iu.test(pad.number)
    : /^(?:0|CH\d*|SH(?:IELD)?\d*|MP\d*|S\d+|TAB\d*)$/iu.test(pad.number);
};

export const contains = (rings: Board['outline'], point: Point): boolean => {
  let inside = false;

  for (const ring of rings) {
    let last = ring.at(-1);

    if (!last) {
      continue;
    }

    for (const next of ring) {
      if (next.y > point.y !== last.y > point.y) {
        const crossing = ((last.x - next.x) * (point.y - next.y)) / (last.y - next.y) + next.x;

        inside = inside !== point.x < crossing;
      }

      last = next;
    }
  }

  return inside;
};

export const onPad = (pad: Pad, point: Point): boolean =>
  contains(pad.outline, point) &&
  (pad.slot
    ? !contains([pad.slot], point)
    : Math.hypot(point.x - pad.x, point.y - pad.y) >= pad.drill / 2);

/**
 * Overlapping pads with one net and one number are one piece of metal. A pad without a number names
 * no terminal, so it joins the numbered pad on its net. Without a net, only the number can join them.
 */
export const sharesTerminal = (pads: readonly Pad[]): boolean => {
  const nets = new Set(pads.map((pad) => pad.net));
  const numbered = pads.filter((pad) => pad.number !== '');
  const numbers = new Set(numbered.map((pad) => pad.number));

  const named = !nets.has('') || numbered.length === pads.length;

  return named && nets.size === 1 && numbers.size <= 1;
};

const rank = (pad: Pad) => (pad.number === '' ? 2 : 0) + (pad.drill > 0 ? 0 : 1);

/**
 * One pad stands for all overlapping pads of a terminal, whatever their file order. A plated pad
 * comes before a surface pad, because it is the one that both faces share.
 */
export const primaryPad = (pads: readonly Pad[]): Pad | null => {
  const ordered = pads.toSorted((a, b) => {
    const area = a.width * a.height - b.width * b.height;

    return rank(a) - rank(b) || area || a.id.localeCompare(b.id);
  });

  return ordered.at(0) ?? null;
};

// A single span across the pad must never bridge a cutout or a drill.
export const solidLand = (pad: Pad): boolean => {
  const rings = exposedRings(pad);
  const [ring] = rings;

  if (!ring || rings.length !== 1 || pad.drill > 0) {
    return false;
  }

  let direction = 0;

  for (const [index, a] of ring.entries()) {
    const b = ring[(index + 1) % ring.length];
    const c = ring[(index + 2) % ring.length];

    if (!b || !c) {
      return false;
    }

    const turn = Math.sign((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x));

    if (turn === 0) {
      continue;
    }

    if (direction !== 0 && turn !== direction) {
      return false;
    }

    direction = turn;
  }

  return direction !== 0;
};

export const distance = (point: Point, ring: readonly Point[]): number => {
  let closest = Infinity;
  let a = ring.at(-1);

  if (!a) {
    return closest;
  }

  for (const b of ring) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const projection = ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1);
    const t = Math.min(1, Math.max(0, projection));
    const x = point.x - (a.x + t * dx);
    const y = point.y - (a.y + t * dy);

    closest = Math.min(closest, x * x + y * y);
    a = b;
  }

  return Math.sqrt(closest);
};

const side = (a: Point, b: Point, p: Point) =>
  (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

const overlaps = (a: number, b: number, c: number, d: number) =>
  Math.max(a, b) >= Math.min(c, d) && Math.max(c, d) >= Math.min(a, b);

const crossesSlot = (ring: Board['outline'][number], slot: Board['outline'][number]) =>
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

export const hasRim = (pad: Pad): boolean => {
  const opening = exposedRings(pad);

  if (!contains(opening, pad)) {
    return false;
  }

  const { slot } = pad;

  if (slot) {
    return (
      slot.every((p) => contains(opening, p)) && !opening.some((ring) => crossesSlot(ring, slot))
    );
  }

  return opening.every((ring) => distance(pad, ring) > pad.drill / 2);
};

// KiCad can return several islands, each with its own holes.
export const regions = (rings: Vector2[][]): Shape[] => {
  if (rings.length === 1 && rings[0]) {
    return [new Shape(rings[0])];
  }

  const paths = new ShapePath();

  paths.userData.style = { fillRule: 'evenodd' };
  paths.subPaths = rings.map((points) => new Path(points));

  return paths.toShapes();
};

export const triangulate = ({
  shape,
  holes,
}: {
  shape: Vector2[];
  holes: Vector2[][];
}): { faces: number[][]; points: Vector2[] } => {
  const faces = ShapeUtils.triangulateShape(shape, holes);
  const points = holes.length === 0 ? shape : shape.concat(holes.flat());

  return { faces, points };
};

export const landFaces = (pad: Pad): { faces: number[][]; points: Vector2[] }[] => {
  const minimum = 3;

  const rings = pad.outline
    .filter((ring) => ring.length >= minimum)
    .map((ring) => ring.map(({ x, y }) => new Vector2(x, -y)));

  if (rings.length === 1 && rings[0]) {
    return [triangulate({ shape: rings[0], holes: [] })];
  }

  return regions(rings).map((area) => triangulate(area.extractPoints(1)));
};
