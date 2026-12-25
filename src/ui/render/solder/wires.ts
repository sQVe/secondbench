import { smallestLeg } from '../../../core/board.ts';
import type { Pad, Part } from '../../../core/board.ts';
import type { Point } from '../geometry.ts';
import { holdsPart } from '../lands.ts';
import { clearOf, obstaclesOf, padObstacle } from '../obstacles.ts';
import { underCase } from '../openings.ts';
import { packageBody } from '../parts/packages.ts';
import { local, radians, rotate } from '../placement.ts';

type Body = NonNullable<ReturnType<typeof packageBody>>;

/** A lead that bends from the wall of a case down into a hole beside it, in the axes of the part. */
interface Wire {
  readonly pad: Pad;
  readonly hole: Point;
  readonly wall: number;
  readonly toward: Point;
  readonly reach: number;
  readonly width: number;
}

const widest = 0.6;
const seat = 0.1;
const clearHole = 0.05;

const wallsBeside = (body: Body, { x, y }: Point) => {
  const across = x - (body.offsetX ?? 0);
  const along = y - body.offset;

  const right = { gap: across - body.width / 2, toward: { x: -1, y: 0 } };
  const left = { gap: -across - body.width / 2, toward: { x: 1, y: 0 } };
  const bottom = { gap: along - body.height / 2, toward: { x: 0, y: -1 } };
  const top = { gap: -along - body.height / 2, toward: { x: 0, y: 1 } };

  return [right, left, bottom, top];
};

const quarter = 4;

/** Tell whether the case is there where the wire enters it. Off a corner, no wall faces the hole. */
const meetsCase = (body: Body, wire: Wire) => {
  const { hole, toward, reach, width } = wire;
  const end = { x: hole.x + toward.x * reach, y: hole.y + toward.y * reach };

  return [-1, 0, 1].every((side) => {
    const shift = (side * width) / quarter;

    return underCase(body, { x: end.x + toward.y * shift, y: end.y + toward.x * shift });
  });
};

const wireTo = (part: Part, body: Body, pad: Pad): Wire | undefined => {
  const hole = local(pad, part, radians(part.angle));

  const facing = wallsBeside(body, hole)
    .map(({ gap, toward }, wall) => ({ gap, toward, wall }))
    .find(({ gap }) => gap > clearHole);

  if (!facing) {
    return undefined;
  }

  const width = Math.min(widest, pad.drill * Math.SQRT1_2);

  const wire = {
    pad,
    hole,
    wall: facing.wall,
    toward: facing.toward,
    reach: facing.gap + seat,
    width,
  };

  return meetsCase(body, wire) ? wire : undefined;
};

// The strip of the board that a wire covers, from its hole to its wall.
const covering = (part: Part, wire: Wire) => {
  const { pad, toward, reach, width } = wire;
  const strip = { from: pad, along: rotate(toward, -radians(part.angle)), reach, width };

  return { part, wire, strip, own: new Set<Pad | Part>([pad, part]) };
};

/** A footprint can offer a contact at more than one place. The part uses one, and nothing says which. */
const withoutSpares = (part: Part, wires: readonly Wire[]) => {
  const wired = new Set(wires.map(({ pad }) => pad));
  const idle = part.pads.filter((pad) => !wired.has(pad));
  const spare = new Set(idle.map((pad) => pad.number));
  const rows = Map.groupBy(wires, ({ pad, wall }) => wall + ' ' + pad.number);
  const uneven = new Set<string>();

  for (const [key, row] of rows) {
    const reaches = row.map(({ reach }) => reach);
    const nearest = reaches.reduce((a, b) => Math.min(a, b));
    const furthest = reaches.reduce((a, b) => Math.max(a, b));

    if (furthest - nearest > clearHole) {
      uneven.add(key);
    }
  }

  return wires.filter(
    ({ pad, wall }) => !spare.has(pad.number) && !uneven.has(wall + ' ' + pad.number),
  );
};

const drawnCase = /^drilled-(?:fab|silk)/u;

// These packages lie on their lands, even if the lands have holes for another part.
const surfacePackage =
  /melf|do-?21[3-5]|(?<![a-z])sm[abc]f?(?![a-z])|(?<!\d)(?:0402|0603|0805|1206|1210|1812|2010|2512)(?!\d)/iu;

const centered = 0.1;

/**
 * Tell whether a part with two wires stands on end, with the middle of its case over one hole. The
 * other wire then bends from its top down into the other hole.
 */
const standsOnEnd = (part: Part, body: Body, contacts: readonly Pad[]): boolean => {
  const slack = Math.min(body.width, body.height) * centered;

  const middle = contacts.filter((pad) => {
    const { x, y } = local(pad, part, radians(part.angle));

    return Math.hypot(x - (body.offsetX ?? 0), y - body.offset) <= slack;
  });

  return contacts.length === 2 && middle.length === 1;
};

const inferWires = (part: Part) => {
  const body = packageBody(part);
  const wired = drawnCase.test(body?.evidence ?? '') && !surfacePackage.test(part.package);

  if (!body || part.models.length > 0 || !wired) {
    return [];
  }

  const contacts = part.pads.filter(
    (pad) => pad.drill >= smallestLeg && pad.number !== '' && !holdsPart(pad, part),
  );

  // A part that stands on one of its contacts can have leads to the others that come from its top.
  const standing = contacts.some((pad) => underCase(body, local(pad, part, radians(part.angle))));

  if (standing && !standsOnEnd(part, body, contacts)) {
    return [];
  }

  const wires = contacts.flatMap((pad) => wireTo(part, body, pad) ?? []);
  const strips = withoutSpares(part, wires).map((wire) => covering(part, wire));

  // A real lead can pass over other metal, but an estimate must not hide it.
  const clear = clearOf(strips, part.pads.map(padObstacle));

  return strips.filter((strip) => clear.has(strip));
};

const inferred = new WeakMap<Part, ReturnType<typeof inferWires>>();

const strungFrom = (part: Part) => {
  const wires = inferred.get(part) ?? inferWires(part);

  inferred.set(part, wires);

  return wires;
};

const findWires = (face: readonly Part[]) => {
  const strips = face.flatMap(strungFrom);
  const obstacles = strips.length > 0 ? obstaclesOf(face) : [];
  const clear = clearOf(strips, obstacles);
  const wires = new Map(face.map((part) => [part, Array.of<Wire>()]));

  for (const strip of strips) {
    if (clear.has(strip)) {
      wires.get(strip.part)?.push(strip.wire);
    }
  }

  return wires;
};

const faces = new WeakMap<readonly Part[], ReadonlyMap<Part, readonly Wire[]>>();

/**
 * Estimate the wires of a drilled part from its drawn case. A hole beside the case can only be
 * reached by a lead that leaves the wall in front of it. Pass the parts of the face it lies on. All
 * parts of one face are settled together. Without its face, no neighbour stops a wire.
 */
export const estimatedWires = (part: Part, face: readonly Part[]): readonly Wire[] => {
  const wires = faces.get(face) ?? findWires(face);

  faces.set(face, wires);

  return wires.get(part) ?? strungFrom(part).map(({ wire }) => wire);
};
