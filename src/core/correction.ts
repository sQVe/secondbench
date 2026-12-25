import { Schema } from 'effect';

import { boardviewPads, footprintKey, smallestLeg } from './board.ts';
import type { Board, Part } from './board.ts';

interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Header {
  readonly columns: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
  readonly center: Point;
}

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

type Placement = Pick<Part, 'x' | 'y' | 'angle'>;

export const partKinds = [
  'array',
  'capacitor',
  'chip',
  'crystal',
  'header',
  'inductor',
  'led',
  'leadless',
  'module',
  'plug',
  'resistor',
  'sensor',
  'socket',
  'switch',
  'through',
  'other',
] as const;

export const partKind = Schema.Literals(partKinds);

/** What the footprint draws around a part, first what shows the body best. */
export const outlineKinds = ['fabrication', 'silkscreen', 'courtyard', 'contacts'] as const;

export const outlineKind = Schema.Literals(outlineKinds);

export type OutlineKind = typeof outlineKind.Type;

const length = Schema.Finite.check(Schema.isBetween({ minimum: 0.1, maximum: 600 }));

/** The body of every part with one footprint. Its size is in millimetres along the axes of the footprint. */
const fittedCorrection = Schema.Struct({
  package: Schema.String,
  fitted: Schema.Literal(true),
  kind: partKind,
  width: length,
  height: length,
  /** Whether the body sits on the face opposite its footprint. */
  opposite: Schema.Boolean,
  /** The outline that the body stands over, if the user picked one. */
  over: Schema.optionalKey(outlineKind),
});

/** What the user says about every part with one footprint. */
export const correction = Schema.Union([
  Schema.Struct({ package: Schema.String, fitted: Schema.Literal(false) }),
  fittedCorrection,
]);

export type Correction = typeof correction.Type;

export type Fitted = typeof fittedCorrection.Type;

/** How sure a model is of its own answer, from 0 to 1. */
const certainty = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

const missing = { fitted: Schema.Literal(false), confidence: certainty };

const seen = {
  fitted: Schema.Literal(true),
  kind: partKind,
  width: length,
  height: length,
  opposite: Schema.Boolean,
  confidence: certainty,
};

/** What a model says about one footprint. */
export const partEstimate = Schema.Union([Schema.Struct(missing), Schema.Struct(seen)]);

export type PartEstimate = typeof partEstimate.Type;

const estimate = Schema.Union([
  Schema.Struct({ package: Schema.String, ...missing }),
  Schema.Struct({
    package: Schema.String,
    ...seen,
    /** The user told the kind by looking, so only the size is an estimate. */
    kindSeen: Schema.optionalKey(Schema.Literal(true)),
  }),
]);

export type Estimate = typeof estimate.Type;

export const partAnswer = Schema.Union([estimate, correction]);

export type PartAnswer = typeof partAnswer.Type;

/** What the AI says about a board, and why it stopped before the last footprint. */
export const partEstimates = Schema.Struct({
  /** The footprints on the board, also those with a saved answer. */
  asked: Schema.Int,
  /** How many of them went to the AI now. */
  sent: Schema.Int,
  estimates: Schema.Array(estimate),
  stopped: Schema.optionalKey(Schema.Literals(['limit', 'time', 'unavailable'])),
});

export type PartEstimates = typeof partEstimates.Type;

const halfTurn = 180;

const turned = ({ x, y }: Point, degrees: number): Point => {
  const angle = (degrees * Math.PI) / halfTurn;

  return {
    x: Math.cos(angle) * x - Math.sin(angle) * y,
    y: Math.sin(angle) * x + Math.cos(angle) * y,
  };
};

/** Return a place on the board in the coordinates of a part. */
export const within = (part: Placement, { x, y }: Point): Point =>
  turned({ x: x - part.x, y: y - part.y }, part.angle);

/** Return a place in the coordinates of one part in those of another, such as the same footprint seen from behind. */
export const across = (from: Placement, to: Placement, place: Point): Point => {
  const { x, y } = turned(place, -from.angle);

  return within(to, { x: x + from.x, y: y + from.y });
};

export const around = (points: readonly Point[]): Box | undefined => {
  if (points.length === 0) {
    return undefined;
  }

  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };

  for (const { x, y } of points) {
    box.left = Math.min(box.left, x);
    box.top = Math.min(box.top, y);
    box.right = Math.max(box.right, x);
    box.bottom = Math.max(box.bottom, y);
  }

  return box;
};

const lands = (part: Part) =>
  boardviewPads(part).flatMap((pad) => pad.outline.flat().map((place) => within(part, place)));

const middleOf = ({ left, top, right, bottom }: Box): Point => ({
  x: (left + right) / 2,
  y: (top + bottom) / 2,
});

const contactsOf = (home: Part, other?: Part) => {
  const behind = other ? lands(other).map((spot) => across(other, home, spot)) : [];

  return around(lands(home)) ?? around(behind);
};

// An estimate of the space between a body and its courtyard. Connectors often keep twice as much.
const clearance = 0.25;

const inside = ({ left, top, right, bottom }: Box): Box => ({
  left: left + clearance,
  top: top + clearance,
  right: right - clearance,
  bottom: bottom - clearance,
});

/** Return the extent of one outline of a footprint, seen from its own face. */
export const outlineOf = (over: OutlineKind, home: Part, other?: Part): Box | undefined => {
  if (over === 'contacts') {
    return contactsOf(home, other);
  }

  if (over === 'silkscreen') {
    return home.layout?.silkscreen;
  }

  const box = around(home.layout?.[over].flat() ?? []);

  return box && over === 'courtyard' ? inside(box) : box;
};

/** Return the middle of the estimated body, or else of the drawing or the pads, seen from the footprint's own face. */
export const middle = (home: Part, other?: Part): Point => {
  const bodied = [home, other].find((part) => part?.mounted === true && part.fit !== undefined);

  if (bodied?.fit) {
    return across(bodied, home, { x: bodied.fit.offsetX, y: bodied.fit.offset });
  }

  const box =
    outlineOf('courtyard', home) ?? outlineOf('fabrication', home) ?? contactsOf(home, other);

  return box ? middleOf(box) : { x: 0, y: 0 };
};

const decimals = 2;

/** Round a length to what the page shows. */
export const shortened = (value: number): number => Number(value.toFixed(decimals));

const finest = 1;
const coarsest = 2.6;
const slack = 0.05;

/** Return the places along one axis if they lie at one pitch. */
const evenly = (values: readonly number[]) => {
  const places = values
    .toSorted((a, b) => a - b)
    .filter((value, index, all) => value - (all[index - 1] ?? -Infinity) > slack);

  const span = (places.at(-1) ?? 0) - (places[0] ?? 0);
  const pitch = places.length > 1 ? span / (places.length - 1) : undefined;

  const even = places.every(
    (value, index) => Math.abs(value - (places[0] ?? 0) - index * (pitch ?? 0)) <= slack,
  );

  return even ? { count: places.length, pitch, middle: (places[0] ?? 0) + span / 2 } : undefined;
};

/** Find a header that fits holes in one or two rows. The file cannot say whether it is there. */
export const headerOf = (holes: readonly Point[]): Header | undefined => {
  const horizontal = evenly(holes.map(({ x }) => x));
  const vertical = evenly(holes.map(({ y }) => y));

  if (!horizontal || !vertical) {
    return undefined;
  }

  const columns = horizontal.count;
  const rows = vertical.count;
  const pitch = horizontal.pitch ?? vertical.pitch ?? 0;
  const square = Math.abs((vertical.pitch ?? pitch) - pitch) <= slack;
  const standard = pitch >= finest - slack && pitch <= coarsest + slack;
  const filled = columns * rows === holes.length && Math.min(columns, rows) <= 2;

  return square && standard && filled
    ? {
        columns,
        rows,
        width: shortened(columns * pitch),
        height: shortened(rows * pitch),
        center: { x: horizontal.middle, y: vertical.middle },
      }
    : undefined;
};

/**
 * Return the middle of the case with the size that the user gave. An outline can show a whole board
 * around a part, so its middle can be far from the part. A case that would lie further from all
 * contacts than its own size goes over them.
 */
const settled = (home: Part, center: Point, { width, height }: Fitted): Point => {
  const places = boardviewPads(home).map((pad) => within(home, pad));
  const contacts = around(places);

  if (!contacts) {
    return center;
  }

  const { left, right, top, bottom } = contacts;
  const aside = Math.max(left - center.x, center.x - right) - width / 2;
  const beyond = Math.max(top - center.y, center.y - bottom) - height / 2;

  const apart = aside > width || beyond > height;

  return apart ? middleOf(contacts) : center;
};

const seatOf = (home: Part, other: Part | undefined, change: Fitted) => {
  const picked = change.over && outlineOf(change.over, home, other);

  return picked ? middleOf(picked) : settled(home, middle(home, other), change);
};

const looseness = 0.2;

/** Return the shape of an upright header if the case is that of a header for the holes and stands on them. */
const upright = (part: Part, center: Point, { kind, width, height }: Fitted) => {
  const pads = boardviewPads(part);
  const drilled = pads.every((pad) => pad.drill > 0);
  const places = pads.map((pad) => within(part, pad));
  const header = kind === 'header' && drilled ? headerOf(places) : undefined;

  if (!header) {
    return undefined;
  }

  const { columns, rows } = header;
  const pitch = header.width / columns;
  const spare = Math.max(Math.abs(header.width - width), Math.abs(header.height - height));

  // A bent header has the same case, but beside its holes.
  const aside = Math.hypot(header.center.x - center.x, header.center.y - center.y);

  return Math.max(spare, aside) <= pitch * looseness
    ? {
        kind,
        evidence: 'vertical-grid',
        axis: Number(columns >= rows),
        rows: Math.min(columns, rows),
        pitch,
        depth: pitch,
      }
    : undefined;
};

const shape = (part: Part, center: Point, change: Fitted) => {
  const { kind, width, height } = change;
  const header = upright(part, center, change);

  if (header) {
    return header;
  }

  if (boardviewPads(part).some((pad) => pad.drill >= smallestLeg)) {
    return { kind: 'through', type: kind, evidence: 'drilled-fab' };
  }

  if (part.mounted && part.fit?.kind === kind) {
    const { openings, ...fit } = part.fit;
    const resized = fit.width !== width || fit.height !== height;
    const moved = Math.hypot(fit.offsetX - center.x, fit.offset - center.y) > slack;

    // The openings were cut for a case of the estimated size and place.
    return resized || moved || !openings ? fit : { ...fit, openings };
  }

  // The renderer has no shape of its own for the rest.
  return kind === 'other'
    ? { kind: 'neutral', type: kind, evidence: 'fabrication' }
    : { kind, evidence: 'fabrication' };
};

const bare = ({ fit: _fit, estimatedSide: _side, estimatedTail: _tail, ...part }: Part): Part => ({
  ...part,
  mounted: false,
});

const absent = (part: Part, dnpEvidence: 'user' | 'ai'): Part => {
  const { layout, ...rest } = bare(part);

  return layout ? { ...rest, layout: { ...layout, dnpEvidence } } : rest;
};

const letters = (reference: string) => /^[A-Z]+/iu.exec(reference)?.[0].toUpperCase() ?? '';

const lettered: Partial<Record<string, Fitted['kind']>> = {
  R: 'resistor',
  C: 'capacitor',
  L: 'inductor',
  FB: 'inductor',
};

/**
 * Tell whether the names of these parts decide their kinds, because one footprint holds several.
 * A part with wires is a shape that all these kinds can have, so it does not contradict a name.
 */
export const namesDecide = (kind: Fitted['kind'], references: readonly string[]): boolean => {
  if (kind === 'through') {
    return false;
  }

  const found = new Set(references.map(letters));

  return found.size > 1 && [...found].some((name) => lettered[name] !== undefined);
};

/** Return the kind that the name of a part gives, if it has two contacts as such parts do. */
const named = (home: Part, other?: Part) => {
  const faces = other ? [home, other] : [home];
  const numbers = faces.flatMap((part) => boardviewPads(part).map((pad) => pad.number));
  const contacts = new Set(numbers);

  return contacts.size === 2 ? lettered[letters(home.reference)] : undefined;
};

/** Take off the mark of the file that nothing is fitted here. */
const present = ({ layout, ...part }: Part): Part => {
  if (!layout) {
    return part;
  }

  const { dnpEvidence: _evidence, ...drawing } = layout;

  return { ...part, layout: { ...drawing, dnp: false } };
};

const confidenceOf = (change: PartAnswer) =>
  'confidence' in change ? change.confidence : undefined;

const bodied = (part: Part, center: Point, change: Fitted, told: boolean): Part => {
  const { layout, ...rest } = present(bare(part));
  const { width, height } = change;
  const confidence = confidenceOf(change);

  const fit = {
    ...shape(part, center, change),
    corrected: true as const,
    ...(confidence === undefined ? {} : { confidence }),
    ...('kindSeen' in change ? { kindSeen: true as const } : {}),
    ...(told ? { named: true as const } : {}),
    width,
    height,
    offsetX: center.x,
    offset: center.y,
  };

  return {
    ...rest,
    mounted: true,
    fit,
    ...(layout ? { layout: { ...layout, role: 'unknown' } } : {}),
  };
};

/** Tell whether the file or the user already says that nothing is fitted here. The AI only estimates that. */
export const unpopulated = ({ layout }: Part): boolean =>
  layout?.dnp === true || (layout?.dnpEvidence ?? 'ai') !== 'ai';

/**
 * Return the parts that an answer reaches. One that the file marks as not fitted stays out if another
 * part has the same footprint, because one answer cannot hold for both.
 */
export const reached = (parts: readonly Part[]): readonly Part[] => {
  const fitted = parts.filter((part) => !unpopulated(part)).map((part) => part.package);
  const populated = new Set(fitted);

  return parts.filter((part) => !unpopulated(part) || !populated.has(part.package));
};

/**
 * Apply what the user or the AI says to every part with that footprint, on both faces. Of two answers
 * about one footprint, the last one counts, so pass the board as imported and the user's answers last. Where the footprint
 * holds several kinds, a resistor, capacitor or inductor keeps the kind that its name gives.
 */
export const correct = (board: Board, corrections: readonly PartAnswer[]): Board => {
  const changes = new Map(corrections.map((change) => [change.package, change]));
  const homes = new Map<string, Part>();
  const others = new Map<string, Part>();

  for (const part of [...board.parts, ...board.back.parts]) {
    (part.layout ? homes : others).set(footprintKey(part), part);
  }

  const references = new Map<string, string[]>();

  const answerable = new Set(reached([...homes.values()]));

  for (const { package: footprint, reference } of answerable) {
    const group = references.get(footprint) ?? [];

    group.push(reference);
    references.set(footprint, group);
  }

  const change = (part: Part): Part => {
    const wanted = changes.get(part.package);
    const home = homes.get(footprintKey(part));

    if (!wanted || !home || !answerable.has(home)) {
      return part;
    }

    if (!wanted.fitted) {
      const evidence = confidenceOf(wanted) === undefined ? 'user' : 'ai';

      return absent(part, evidence);
    }

    const other = others.get(footprintKey(part));
    const owner = wanted.opposite && other ? other : home;

    if (part !== owner) {
      return present(bare(part));
    }

    const decided = namesDecide(wanted.kind, references.get(part.package) ?? []);
    const kind = decided ? named(home, other) : undefined;
    const center = across(home, part, seatOf(home, other, wanted));

    return bodied(part, center, { ...wanted, kind: kind ?? wanted.kind }, kind !== undefined);
  };

  return {
    ...board,
    parts: board.parts.map(change),
    back: { ...board.back, parts: board.back.parts.map(change) },
  };
};
