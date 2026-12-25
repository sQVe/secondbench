import { exposedRings } from '../../../core/board.ts';
import type { Pad, Part } from '../../../core/board.ts';
import type { Point } from '../geometry.ts';
import { holdsPart } from '../lands.ts';
import { underCase } from '../openings.ts';
import { packageBody } from '../parts/packages.ts';
import { statesLeads } from '../parts/terminations.ts';
import { local, radians } from '../placement.ts';

type Body = NonNullable<ReturnType<typeof packageBody>>;

interface Wall {
  readonly vertical: boolean;
  readonly sign: number;
  readonly start: number;
  readonly past: number;
  readonly inner: number;
}

const footed = new Set(['switch', 'capacitor', 'socket', 'plug', 'header', 'led']);
const plain = new Set(['neutral', 'switch', 'capacitor']);

// A moulded part this small comes with and without leads on the same footprint.
const smallest = 2;

const alike = 0.02;

const namesContact = (part: Part, pad: Pad) => pad.number !== '' && !holdsPart(pad, part);

/** Count the areas below a limit. The areas go from small to large. */
const below = (areas: readonly number[], limit: number) => {
  let low = 0;
  let high = areas.length;

  while (low < high) {
    const middle = Math.floor((low + high) / 2);

    if ((areas[middle] ?? limit) < limit) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
};

const findTwins = (part: Part) => {
  const areas = part.pads
    .filter((pad) => namesContact(part, pad))
    .map((pad) => pad.width * pad.height)
    .toSorted((a, b) => a - b);

  return new Map(
    part.pads.map((pad) => {
      const area = pad.width * pad.height;
      const similar = below(areas, area * (1 + alike)) - below(areas, area * (1 - alike));

      return [pad, similar - Number(namesContact(part, pad))];
    }),
  );
};

const found = new WeakMap<Part, ReadonlyMap<Pad, number>>();

/** Count for each pad the other contacts that have a land of its size. */
const twins = (part: Part) => {
  const counts = found.get(part) ?? findTwins(part);

  found.set(part, counts);

  return counts;
};

// A key switch socket stands on pegs in the board, so its two lands are contacts at any size.
const onPegs = (part: Part) => packageBody(part)?.evidence === 'standard-holes';

/** An answer from the user settles the kind. The AI can be wrong, so its answer is only an estimate. */
const isAnswered = ({ fit }: Part) => {
  const told = fit?.confidence === undefined || fit.kindSeen === true;

  return fit?.corrected === true && told;
};

/** A tab that only holds the part has a land of its own size. A lead has the land of a contact. */
const isContact = (part: Part, pad: Pad) => {
  if (isAnswered(part)) {
    return namesContact(part, pad);
  }

  if (part.fit?.type === 'chip' && !namesContact(part, pad)) {
    return false;
  }

  const paired = pad.number !== '' && (twins(part).get(pad) ?? 0) > 0;
  const pegged = onPegs(part) && namesContact(part, pad);

  return paired || pegged;
};

const ledContacts = 4;

// These types also come as bare ceramic blocks, whose lands run out past them too.
const canBeBare = (part: Part, type: string) => {
  switch (type) {
    case 'led': {
      const sizes = twins(part);
      const counts = Array.from(sizes.values());

      return !counts.some((count) => count >= ledContacts - 1);
    }

    case 'capacitor':
      return !statesLeads(part);
    default:
      return false;
  }
};

const typesWithLeads = new Set(['socket', 'plug', 'switch', 'header', 'array', 'other']);

/** The user named the type, so a land past the wall can only be there for a lead. A capacitor can still be bare. */
const answeredFeet = (part: Part, body: Body, type: string) => {
  if (type === 'capacitor') {
    return Math.max(body.width, body.height) > smallest && !canBeBare(part, type);
  }

  if (type === 'led') {
    const contacts = part.pads.filter((pad) => namesContact(part, pad));
    const numbers = new Set(contacts.map((pad) => pad.number));

    return numbers.size > 2;
  }

  return typesWithLeads.has(type);
};

const shortest = 0.2;
const seat = 0.1;

/**
 * Find the wall that most of an outline runs out past, and how far its ends lie from that wall. With
 * some slack, an outline that ends just before a wall still counts as past it.
 */
export const nearestWall = (
  body: Pick<Body, 'width' | 'height' | 'offset' | 'offsetX'>,
  outline: readonly Point[],
  slack = 0,
): Wall => {
  const x = body.offsetX ?? 0;

  const walls = [
    { vertical: false, sign: 1, start: x + body.width / 2 },
    { vertical: false, sign: -1, start: x - body.width / 2 },
    { vertical: true, sign: 1, start: body.offset + body.height / 2 },
    { vertical: true, sign: -1, start: body.offset - body.height / 2 },
  ].map((wall) => {
    const along = outline.map((p) => ((wall.vertical ? p.y : p.x) - wall.start) * wall.sign);
    const past = Math.max(...along);

    const inner = Math.min(...along);

    return Object.assign(wall, { past, inner, share: (past + slack) / (past - inner) });
  });

  return walls.reduce((best, next) => (next.share > best.share ? next : best));
};

const legReach = 0.6;
const roundOff = 1e-6;

const findLegged = (part: Part, body: Body) => {
  const angle = radians(part.angle);

  const reaches = part.pads
    .filter((pad) => namesContact(part, pad))
    .map((pad) => {
      const outline = exposedRings(pad)
        .flat()
        .map((place) => local(place, part, angle));

      return nearestWall(body, outline).past;
    })
    .filter((past) => past > roundOff);

  return reaches.length > 1 && Math.min(...reaches) >= legReach - roundOff;
};

const legged = new WeakMap<Part, boolean>();

/** The lands of a leadless chip run out past its case only a little. Those of a chip with legs carry whole feet. */
const isLegged = (part: Part, body: Body) => {
  const known = legged.get(part) ?? findLegged(part, body);

  legged.set(part, known);

  return known;
};

/** Tell whether a surface part of this type has leads that run out from its case over its lands. */
export const hasFeet = (part: Part): boolean => {
  const body = packageBody(part);

  if (!body) {
    return false;
  }

  const type = part.fit?.type ?? body.kind;

  if (isAnswered(part)) {
    return body.evidence !== 'vertical-grid' && answeredFeet(part, body, type);
  }

  if (Math.max(body.width, body.height) <= smallest) {
    return false;
  }

  if (body.kind === 'neutral' && type === 'chip') {
    return isLegged(part, body);
  }

  return plain.has(body.kind) && footed.has(type) && !canBeBare(part, type);
};

/** Find the wall that most of a land runs out past, if the case stands there. */
export const footWall = (
  part: Part,
  pad: Pad,
  center: Point,
  outline: readonly Point[],
): Wall | undefined => {
  const body: Body | null = packageBody(part);

  if (!body || !isContact(part, pad)) {
    return undefined;
  }

  const wall = nearestWall(body, outline);
  const inside = wall.start - wall.sign * seat;
  const root = wall.vertical ? { x: center.x, y: inside } : { x: inside, y: center.y };

  // A notch that keeps the contact free does not take the wall away.
  const whole = { ...body, openings: [] };

  return wall.past >= shortest && underCase(whole, root) ? wall : undefined;
};
