import type { Part } from '../../../core/board.ts';
import { holdsPart } from '../lands.ts';
import { local, radians } from '../placement.ts';
import { ceramicChip, surfaceCan, wrapsEnds } from './terminations.ts';
import { estimateDepth } from './thickness.ts';

interface Body {
  readonly kind: string;
  readonly lead?: 'socket' | 'fine';
  readonly width: number;
  readonly height: number;
  readonly offset: number;
  readonly core: number;
  readonly offsetX?: number;
  readonly evidence?: string;
  readonly axis?: number;
  readonly pitch?: number;
  readonly opening?: number;
  readonly depth?: number;
  readonly rise?: number;
  readonly seat?: NonNullable<Part['fit']>['seat'];
  readonly statedHeight?: number;
  readonly openings?: NonNullable<Part['fit']>['openings'];
  readonly actuator?: number;
  readonly solderIds?: readonly string[];
  readonly antenna?: number;
  readonly rows?: number;
  readonly spacing?: number;
}

const heights: Record<string, number> = {
  array: 0.53,
  contact: 0.78,
  flex: 0.28,
  neutral: 0.7,
  through: 2,
  crystal: 0.85,
  switch: 0.7,
  inductor: 0.8,
  sensor: 2.5,
  socket: 2.9,
  chip: 1.04,
  leadless: 0.93,
  capacitor: 0.56,
  resistor: 0.42,
  led: 0.55,
};

export const capOverlap = 0.03;

export const gap = 0.035;

const passiveSizes: Record<string, { width: number; height: number }> = {
  '0402': { width: 1, height: 0.5 },
  '0603': { width: 1.6, height: 0.8 },
  '0805': { width: 2, height: 1.25 },
  '1206': { width: 3.2, height: 1.6 },
};

const passiveKinds: Record<string, string> = { R: 'resistor', C: 'capacitor', LED: 'led' };

const coreFraction = 0.65;

const qwiic: Body = {
  kind: 'socket',
  lead: 'socket',
  width: 5.9,
  height: 4.2,
  offset: 2.6,
  core: 0,
};

const packages: Record<string, Body> = {
  'SOT23-5': { kind: 'chip', width: 1.6, height: 2.9, offset: 0, core: 0 },
  'SOT-23-5': { kind: 'chip', width: 1.6, height: 2.9, offset: 0, core: 0 },
  'GM-X02': { kind: 'sensor', width: 5, height: 5, offset: 0, core: 0 },
  'JST_1x04_P1.0mm_Horizontal_SMD': qwiic,
  'JST_SMD_1.0mm-4_RA': qwiic,
};

const integratedCircuit = (name: string, part: Part): Body | null => {
  const dimensions =
    /(?:^|_)(TSSOP|VSSOP|LGA|QFN|SOIC)-(\d{1,4})_(\d{1,2}(?:\.\d+)?)x(\d{1,2}(?:\.\d+)?)mm/u.exec(
      name,
    );

  if (!dimensions) {
    return null;
  }

  const width = Number(dimensions[3]);
  const height = Number(dimensions[4]);
  const pins = Number(dimensions[2]);
  const minimum = 0.1;
  const rows = part.fit?.kind === 'chip';

  if (!rows && pins !== part.pads.length) {
    return null;
  }

  if (pins < 2 || Math.min(width, height) < minimum) {
    return null;
  }

  if (dimensions[1] === 'TSSOP' || dimensions[1] === 'VSSOP') {
    return { kind: 'chip', width, height, offset: 0, core: 0, lead: 'fine' };
  }

  const leadless = dimensions[1] === 'LGA' || dimensions[1] === 'QFN';
  const kind = leadless ? 'leadless' : 'chip';

  return { kind, width, height, offset: 0, core: 0 };
};

export const isSod323 = (part: Part): boolean =>
  /(?:^|:)(?:D_)?SOD-?323F?(?:_|$)/u.test(part.package);

export const isSot23Triple = (part: Part): boolean =>
  /(?:^|:)SOT-?23(?:-3)?(?:_|$)/u.test(part.package);

const measuredBody = (part: Part): Body | null =>
  part.estimatedBody ? { ...part.estimatedBody, kind: 'chip', core: 0, offset: 0 } : null;

const isSod123 = (part: Part): boolean =>
  part.pads.length === 2 && /(?:^|:)(?:D_)?SOD-?123(?:_|$)/u.test(part.package);

const namedPassive = (name: string, part: Part): Body | null => {
  const [letters = '', code = ''] = name.split('_');
  const size = passiveSizes[code];
  const kind = passiveKinds[letters];
  const chip = kind !== 'capacitor' || ceramicChip(part.package) !== undefined;

  return kind !== undefined && size && chip
    ? { kind, ...size, offset: 0, core: size.width * coreFraction }
    : null;
};

const namedBody = (part: Part): Body | null => {
  const name = part.package.slice(part.package.lastIndexOf(':') + 1);

  if (Object.hasOwn(packages, name)) {
    return packages[name] ?? null;
  }

  if (isSot23Triple(part)) {
    return { kind: 'chip', width: 1.4, height: 3, offset: 0, core: 0 };
  }

  if (isSod323(part)) {
    return { kind: 'chip', width: 1.7, height: 1.25, offset: 0, core: 0 };
  }

  if (isSod123(part)) {
    return { kind: 'chip', width: 2.675, height: 1.6, offset: 0, core: 0 };
  }

  if (/^(?:R|C|LED)_\d{4}(?:_|$)/u.test(name)) {
    return namedPassive(name, part);
  }

  return integratedCircuit(name, part) ?? measuredBody(part);
};

const terminalCounts = { pair: 2, triple: 3, fivePin: 5, qwiic: 6, sensor: 8 };

const straddles = (part: Part, body: Body, count: number) => {
  if (part.pads.length !== count) {
    return false;
  }

  const angle = radians(part.angle);
  const ends = part.pads.map((pad) => local(pad, part, angle));
  const margin = 0.1;
  const sideClearance = body.height / 2 + margin;
  const row = count === terminalCounts.pair ? margin : sideClearance;
  const center = part.fit?.offsetX ?? 0;
  const minimumReach = 0.3;
  const near = body.width * minimumReach;
  const far = body.width;
  let left = 0;

  for (const p of ends) {
    const dx = p.x - center;

    if (
      Math.abs(dx) < near ||
      Math.abs(dx) > far ||
      Math.abs(p.y - (part.fit?.offset ?? 0)) > row
    ) {
      return false;
    }

    if (dx < 0) {
      left++;
    }
  }

  return Math.abs(count - 2 * left) <= 1;
};

const terminalPattern = (part: Part, body: Body) => {
  if (body.core > 0 || isSod323(part) || isSod123(part)) {
    return straddles(part, body, terminalCounts.pair);
  }

  if (isSot23Triple(part)) {
    return straddles(part, body, terminalCounts.triple);
  }

  if (body.kind === 'chip') {
    const count = /SOT-?23-5$/u.test(part.package) ? terminalCounts.fivePin : part.pads.length;

    return straddles(part, body, count);
  }

  if (body.kind === 'sensor' && part.pads.length !== terminalCounts.sensor) {
    return false;
  }

  const angle = radians(part.angle);

  return part.pads.every((p) => {
    const { x, y } = local(p, part, angle);

    return Math.abs(x) <= body.width && Math.abs(y) <= body.height;
  });
};

const corroborated = (part: Part, body: Body) => {
  const fit = part.fit;

  if (fit && fit.kind !== 'neutral') {
    return true;
  }

  const tolerance = 0.25;

  const mismatch =
    fit &&
    Math.max(Math.abs(fit.width / body.width - 1), Math.abs(fit.height / body.height - 1)) >
      tolerance;

  if (mismatch === true) {
    return false;
  }

  if (body.kind === 'socket') {
    return !part.layout || part.pads.length === terminalCounts.qwiic;
  }

  if (part.pads.some((pad) => pad.drill > 0)) {
    return false;
  }

  return terminalPattern(part, body);
};

const chipKind = ({ kind }: NonNullable<Part['fit']>, part: Part) => {
  if (kind === 'led') {
    // An LED with more contacts has them all beneath it.
    const contacts = part.pads.filter((pad) => pad.number !== '' && !holdsPart(pad, part));
    const numbers = new Set(contacts.map((pad) => pad.number));

    return numbers.size <= 2;
  }

  return ['resistor', 'capacitor', 'inductor'].includes(kind);
};

const endCapped = (fit: NonNullable<Part['fit']>, part: Part) =>
  !['four-lands', 'paired-array', 'recessed-sides', 'bottom-lands'].includes(fit.evidence) &&
  chipKind(fit, part);

const fittedBody = (fit: NonNullable<Part['fit']>, known: Body | null, part: Part): Body => {
  if (fit.evidence === 'perimeter-rows') {
    return { ...fit, core: 0, lead: 'fine' };
  }

  if (known && fit.kind === 'neutral') {
    return { ...known, offsetX: fit.offsetX, offset: fit.offset };
  }

  if (known?.kind === 'chip' && fit.kind === 'chip') {
    return { ...known, ...fit };
  }

  if (fit.kind === 'socket') {
    return { ...fit, core: 0, lead: 'socket' };
  }

  if (!endCapped(fit, part)) {
    return { ...fit, core: 0 };
  }

  if (!wrapsEnds(fit, part)) {
    const name = part.package.slice(part.package.lastIndexOf(':') + 1);
    const evidence = surfaceCan(fit, name) ? 'surface-can' : 'bottom-lands';

    return { ...fit, evidence, core: 0 };
  }

  const length = fit.axis === 1 ? fit.height : fit.width;

  return { ...fit, core: length * coreFraction };
};

export const coreSize = (body: Body): { width: number; height: number } =>
  body.axis === 1
    ? { width: body.width, height: body.core || body.height }
    : { width: body.core || body.width, height: body.height };

const withinClearance = (part: Part, body: Body): boolean => {
  const courtyard = part.layout?.courtyard;

  // The importer checks the on-board seat of an edge plug. Its shell is outside the PCB.
  // The courtyard of a header does not bound the board that is plugged into it.
  // Some libraries draw the cutout of a key switch as its courtyard, and its flange is wider.
  const keySwitch = body.evidence === 'standard-holes' && body.kind !== 'neutral';

  const passes = keySwitch || body.evidence === 'straddle' || body.seat !== undefined;

  if (!courtyard || passes) {
    return true;
  }

  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  let corners = 0;

  for (const stroke of courtyard) {
    for (const p of stroke) {
      left = Math.min(left, p.x);
      right = Math.max(right, p.x);
      top = Math.min(top, p.y);
      bottom = Math.max(bottom, p.y);
    }

    corners += stroke.length;
  }

  const minimumCorners = 4;

  if (corners < minimumCorners) {
    return true;
  }

  const tolerance = 0.01;

  const fits = (low: number, high: number, center: number, span: number) =>
    center - span / 2 >= low - tolerance && center + span / 2 <= high + tolerance;

  return (
    fits(left, right, body.offsetX ?? 0, body.width) && fits(top, bottom, body.offset, body.height)
  );
};

const useModel = (part: Part, known: Body | null) => {
  const kind = part.fit?.kind;
  const partial = kind === 'flex' || kind === 'neutral';
  const preferModel = partial || known !== null;

  return part.models.length > 0 && preferModel && kind !== 'inductor';
};

const chooseBody = (part: Part): Body | null => {
  if (!part.mounted) {
    return null;
  }

  const known = part.pads.length > 0 || part.models.length > 0 ? namedBody(part) : null;
  const fit = part.fit;

  if (useModel(part, known)) {
    return known;
  }

  if (part.layout && part.layout.role !== 'unknown') {
    return null;
  }

  const supported = known && corroborated(part, known) ? known : null;
  const candidate = fit ? fittedBody(estimateDepth(fit, part), supported, part) : supported;

  return candidate && withinClearance(part, candidate) ? candidate : null;
};

const lowProfileDepth = 0.8;

const shieldEvidence = new Set([
  'shield-fab',
  'card-frame',
  'type-a-shell',
  'type-c-shell',
  'micro-b-shell',
  'modular-jack',
]);

export const shielded = (body: Body): boolean => shieldEvidence.has(body.evidence ?? '');

const buttonFraction = 0.31;

export const buttonRadius = (body: Body): number =>
  body.actuator ?? Math.min(body.width, body.height) * buttonFraction;

/** Tell whether a body stands clear of the board, so that a slanted line can pass beneath it. */
export const raised = (body: Body): boolean => body.rise !== undefined;

const lowestRoom = 2;

/** Tell whether a body stands high enough for other parts and their leads beneath it. */
export const roomBeneath = (body: Body): boolean =>
  body.rise !== undefined && body.rise >= lowestRoom;

const seats = new WeakMap<Part, Part>();

/** Return the header beneath a plugged-in board, or the socket beneath a chip, as a part of its own. */
export const seated = (part: Part): Part | undefined => {
  if (!part.fit?.seat) {
    return undefined;
  }

  const seat = seats.get(part) ?? { ...part, fit: part.fit.seat };

  seats.set(part, seat);

  return seat;
};

/** Return the socket beneath a chip as a part of its own. */
export const chipSocket = (part: Part): Part | undefined =>
  part.fit?.evidence === 'inline-rows' ? seated(part) : undefined;

/** Return what lies on the board and covers or joins its lands. For a chip in a socket that is the socket. */
export const grounded = (part: Part): Part => chipSocket(part) ?? part;

/** Return how high the underside of a body stands above the board. */
export const elevation = (body: Body): number => body.rise ?? gap + (body.seat?.depth ?? 0);

export const bodyDepth = (body: Body): number => {
  if (body.depth !== undefined) {
    return body.depth;
  }

  if (body.evidence === 'bent-rows' && body.pitch !== undefined) {
    return body.pitch * 2;
  }

  return body.kind === 'socket' && body.evidence === 'opposing-rows'
    ? lowProfileDepth
    : (heights[body.kind] ?? 1);
};

const givenBody = (part: Part): Body | undefined =>
  part.mounted && part.fit?.corrected === true
    ? fittedBody(estimateDepth(part.fit, part), null, part)
    : undefined;

const bodies = new WeakMap<Part, Body | null>();

export const packageBody = (part: Part): Body | null => {
  const cached = bodies.get(part);

  if (cached !== undefined) {
    return cached;
  }

  const body = givenBody(part) ?? chooseBody(part);

  bodies.set(part, body);

  return body;
};
