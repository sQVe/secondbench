import { Schema } from 'effect';

import { boardviewPads, footprintKey } from './board.ts';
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

const length = Schema.Finite.check(Schema.isBetween({ minimum: 0.1, maximum: 600 }));

/** The body of every part with one footprint. Its size is in millimetres along the axes of the footprint. */
export const fittedCorrection = Schema.Struct({
  package: Schema.String,
  fitted: Schema.Literal(true),
  kind: partKind,
  width: length,
  height: length,
  /** Whether the body sits on the face opposite its footprint. */
  opposite: Schema.Boolean,
  /** The body stands on its contacts, wherever the outline lies. */
  onContacts: Schema.optionalKey(Schema.Literal(true)),
});

/** What the user says about every part with one footprint. */
export const correction = Schema.Union([
  Schema.Struct({ package: Schema.String, fitted: Schema.Literal(false) }),
  fittedCorrection,
]);

export type Correction = typeof correction.Type;

export type Fitted = typeof fittedCorrection.Type;

const halfTurn = 180;

const turned = ({ x, y }: Point, degrees: number): Point => {
  const angle = (degrees * Math.PI) / halfTurn;

  return {
    x: Math.cos(angle) * x - Math.sin(angle) * y,
    y: Math.sin(angle) * x + Math.cos(angle) * y,
  };
};

/** Return a place on the board in the coordinates of a part. */
export const within = (part: Part, { x, y }: Point): Point =>
  turned({ x: x - part.x, y: y - part.y }, part.angle);

/** Return a place in the coordinates of one part in those of another, such as the same footprint seen from behind. */
export const across = (from: Part, to: Part, place: Point): Point => {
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

/** Return the middle of the estimated body, or else of the drawing or the pads, seen from the footprint's own face. */
export const middle = (home: Part, other?: Part): Point => {
  const bodied = [home, other].find((part) => part?.mounted === true && part.fit !== undefined);

  if (bodied?.fit) {
    return across(bodied, home, { x: bodied.fit.offsetX, y: bodied.fit.offset });
  }

  const behind = other ? lands(other).map((place) => across(other, home, place)) : [];

  const box =
    around(home.layout?.courtyard.flat() ?? []) ??
    around(home.layout?.fabrication.flat() ?? []) ??
    around(lands(home)) ??
    around(behind);

  return box ? { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 } : { x: 0, y: 0 };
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
const settled = (home: Part, center: Point, { width, height, onContacts }: Fitted): Point => {
  const places = boardviewPads(home).map((pad) => within(home, pad));
  const contacts = around(places);

  if (!contacts) {
    return center;
  }

  const { left, right, top, bottom } = contacts;
  const aside = Math.max(left - center.x, center.x - right) - width / 2;
  const beyond = Math.max(top - center.y, center.y - bottom) - height / 2;

  const apart = aside > width || beyond > height;

  return onContacts === true || apart ? { x: (left + right) / 2, y: (top + bottom) / 2 } : center;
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

  if (boardviewPads(part).some((pad) => pad.drill > 0)) {
    return { kind: 'through', type: kind, evidence: 'drilled-fab' };
  }

  if (part.mounted && part.fit?.kind === kind) {
    const { openings, ...fit } = part.fit;
    const resized = fit.width !== width || fit.height !== height;

    // The openings were cut for a case of the estimated size.
    return resized || !openings ? fit : { ...fit, openings };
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

const absent = (part: Part): Part => {
  const { layout, ...rest } = bare(part);

  return layout ? { ...rest, layout: { ...layout, dnpEvidence: 'user' } } : rest;
};

const bodied = (part: Part, center: Point, change: Fitted): Part => {
  const { layout, ...rest } = bare(part);
  const { width, height } = change;

  const fit = {
    ...shape(part, center, change),
    corrected: true as const,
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

/** Tell whether the file already says that nothing is fitted here. */
export const unpopulated = ({ layout }: Part): boolean =>
  layout?.dnp === true || layout?.dnpEvidence !== undefined;

/** Apply what the user says to every part with that footprint, on both faces. */
export const correct = (board: Board, corrections: readonly Correction[]): Board => {
  const changes = new Map(corrections.map((change) => [change.package, change]));
  const homes = new Map<string, Part>();
  const others = new Map<string, Part>();

  for (const part of [...board.parts, ...board.back.parts]) {
    (part.layout ? homes : others).set(footprintKey(part), part);
  }

  const change = (part: Part): Part => {
    const wanted = changes.get(part.package);
    const home = homes.get(footprintKey(part));

    if (!wanted || !home || unpopulated(home)) {
      return part;
    }

    if (!wanted.fitted) {
      return absent(part);
    }

    const other = others.get(footprintKey(part));
    const owner = wanted.opposite && other ? other : home;

    return part === owner
      ? bodied(part, across(home, part, settled(home, middle(home, other), wanted)), wanted)
      : bare(part);
  };

  return {
    ...board,
    parts: board.parts.map(change),
    back: { ...board.back, parts: board.back.parts.map(change) },
  };
};
