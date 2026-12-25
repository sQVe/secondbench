import { footprintKey } from '../../../core/board.ts';
import type { Pad, Part } from '../../../core/board.ts';
import { distance, hasRim, holdsPart } from '../lands.ts';
import { clearOf, obstaclesOf } from '../obstacles.ts';
import { packageBody, shielded } from '../parts/packages.ts';

/** The end of a lead that comes through its hole from a part on the other face. */
export interface Tail {
  /** The part and its pad as this face lists them. */
  readonly part: Part;
  readonly pad: Pad;
  readonly width: number;
  readonly breadth: number;
  /** The direction of its broad side on the board, in radians. */
  readonly turn: number;
}

/** How far a tail stands out of the board, in millimetres. This is an estimate. */
export const tailLength = 1;
const widestLeg = 2;

const padKey = (part: Part, pad: Pad) =>
  JSON.stringify([footprintKey(part), part.x, part.y, pad.id]);

const drilled = (part: Part) => part.pads.filter((pad) => pad.drill > 0 && pad.number !== '');

/** A hole that shares its number with a land can be a via, or a second way to fit the part. */
const spareHole = (part: Part, pad: Pad) =>
  part.pads.some((other) => other.drill === 0 && other.number === pad.number);

/** A wide round hole that only holds the part can take a screw. */
const screwHole = (part: Part, pad: Pad) =>
  !pad.slot && pad.drill > widestLeg && holdsPart(pad, part);

const filledHoles = (part: Part) => {
  const body = packageBody(part);

  if (!body || part.models.length > 0) {
    return [];
  }

  const shell = shielded(body);

  return drilled(part).filter((pad) => {
    const used = shell || !spareHole(part, pad);

    return used && !screwHole(part, pad);
  });
};

const tailIn = (part: Part, pad: Pad): Tail => {
  const slot = pad.slot ?? [];
  const reach = (point: { x: number; y: number }) => Math.hypot(point.x - pad.x, point.y - pad.y);
  const end = slot.reduce((far, point) => (reach(point) > reach(far) ? point : far), pad);
  const across = slot.length > 0 ? 2 * distance(pad, slot) : pad.drill;
  const width = across * Math.SQRT1_2;
  // The same clearance all around the lead.
  const breadth = width + Math.max(0, 2 * reach(end) - across);

  return { part, pad, width, breadth, turn: Math.atan2(end.y - pad.y, end.x - pad.x) };
};

const stripOf = (tail: Tail) => {
  const along = { x: Math.cos(tail.turn), y: Math.sin(tail.turn) };
  const half = tail.breadth / 2;
  const from = { x: tail.pad.x - along.x * half, y: tail.pad.y - along.y * half };

  return {
    tail,
    strip: { from, along, reach: tail.breadth, width: tail.width },
    own: new Set<Pad | Part>([tail.pad, tail.part]),
  };
};

const findTails = (face: readonly Part[], opposite: readonly Part[]): readonly Tail[] => {
  const filled = new Set(
    opposite.flatMap((part) => filledHoles(part).map((pad) => padKey(part, pad))),
  );

  if (filled.size === 0) {
    return [];
  }

  const strips = face
    .filter((part) => !part.mounted)
    .flatMap((part) =>
      drilled(part)
        .filter((pad) => filled.has(padKey(part, pad)) && !spareHole(part, pad) && hasRim(pad))
        .map((pad) => stripOf(tailIn(part, pad))),
    );

  const clear = clearOf(strips, obstaclesOf(face));

  return strips.filter((strip) => clear.has(strip)).map(({ tail }) => tail);
};

const faces = new WeakMap<readonly Part[], { opposite: readonly Part[]; tails: readonly Tail[] }>();

/** Estimate the soldered ends of the leads on the face that lies away from their parts. */
export const estimatedTails = (
  face: readonly Part[],
  opposite: readonly Part[],
): readonly Tail[] => {
  const cached = faces.get(face);

  if (cached?.opposite === opposite) {
    return cached.tails;
  }

  const tails = findTails(face, opposite);

  faces.set(face, { opposite, tails });

  return tails;
};
