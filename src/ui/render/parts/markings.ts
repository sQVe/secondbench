import type { Board, Part } from '../../../core/board.ts';
import { local, radians } from '../placement.ts';
import { packageBody, isSod323, isSot23Triple } from './packages.ts';

type Mark = Board['markings'][number];

interface Placement {
  body: ReturnType<typeof packageBody>;
  shape: 'step' | 'estimated' | 'unknown';
  terminals: 'geometry' | 'reviewed-finish' | 'package' | 'unknown';
  marking: Mark | undefined;
  ink: 'observed' | 'estimated' | 'unknown';
  finish: string;
  conflict: boolean;
}

type Body = NonNullable<Placement['body']>;

const powers: Record<string, number> = { R: 0, k: 3, K: 3, M: 6 };
const limit = 9;

const resistorFields = (value: string) => {
  const [ohmic, ...details] = value.trim().split(/[\s/]+/u);

  if (
    ohmic === undefined ||
    details.some((field) => !/^(?:R\d{4,5}|\d+(?:\.\d+)?%)$/iu.test(field))
  ) {
    return undefined;
  }

  return /^(\d+)(?:\.(\d+))?([RkKM]?)(\d*)$/u.exec(ohmic);
};

// Two significant digits, then the number of zeros.
const digitCode = (digits: string, power: number) => {
  const significant = digits.replace(/0+$/u, '');

  if (significant === '') {
    return '000';
  }

  const exponent = power + digits.length - 2;

  return significant.length <= 2 && exponent >= 0 && exponent <= limit
    ? significant.padEnd(2, '0') + String(exponent)
    : undefined;
};

const resistorCode = (value: string) => {
  const match = resistorFields(value);

  if (!match) {
    return undefined;
  }

  const [, whole = '', decimal, unit = '', fraction = ''] = match;

  if (decimal !== undefined && fraction !== '') {
    return undefined;
  }

  // Read the digits, because a float turns 4.1M into 4099999.9999999995.
  const places = decimal ?? fraction;

  return digitCode((whole + places).replace(/^0+/u, ''), (powers[unit] ?? 0) - places.length);
};

// Package codes are estimates because a value alone cannot identify the fitted production lot.
// Fairchild BSS138, Package Marking, and Nexperia PMEG4005EJ, table 4.
const deviceCode = (part: Part) => {
  const value = part.value.toUpperCase();

  if (value === 'BSS138' && isSot23Triple(part)) {
    return 'SS';
  }

  if (value === 'PMEG4005EJ' && isSod323(part)) {
    return 'CE';
  }

  if (/^(?:U|IC|Q)\d/u.test(part.reference) && /^[A-Z]{1,4}\d[A-Z0-9]{1,5}$/u.test(value)) {
    return value;
  }

  return undefined;
};

const identifier = (part: Part, body: Body) => {
  const minimumWidth = 2.75;
  const charactersPerMillimeter = 2.5;

  if (!/^(?:IC|U)\d/iu.test(part.reference) || Math.min(body.width, body.height) < minimumWidth) {
    return undefined;
  }

  const value = part.value.trim().toUpperCase();

  const code = /^([A-Z0-9]{4,16})(?:[-_][A-Z0-9.]+)?(?:\s*\([A-Z0-9. -]{1,28}\))?$/u.exec(
    value,
  )?.[1];

  if (code === undefined || !/[A-Z]/u.test(code) || !/\d/u.test(code)) {
    return undefined;
  }

  if (/^(?:[WV]?QFN|DFN|[LT]?QFP|SOT|T?SSOP|SOIC|LGA|BGA|DIP|IC)\d+$/u.test(code)) {
    return undefined;
  }

  return code.length <= Math.max(body.width, body.height) * charactersPerMillimeter
    ? code
    : undefined;
};

export const firstCorner = (part: Part, body: Body): { x: number; y: number } | undefined => {
  const candidates = part.pads.filter((pad) => pad.number === '1');
  const first = candidates[0];

  if (!first || candidates.length !== 1) {
    return undefined;
  }

  const pin = local(first, part, radians(part.angle));

  return { x: pin.x - (body.offsetX ?? 0), y: pin.y - body.offset };
};

const orientationMark = (part: Part, body: Body) => {
  const corner = firstCorner(part, body);
  const threshold = 0.15;

  return corner &&
    Math.abs(corner.x) > threshold * body.width &&
    Math.abs(corner.y) > threshold * body.height
    ? { pinOne: 'dot' }
    : {};
};

const inscription = (part: Part, body: Body) => {
  const minimum = 1.6;

  if (body.kind === 'resistor' && Math.max(body.width, body.height) >= minimum) {
    return { text: resistorCode(part.value) };
  }

  if (body.kind === 'chip' || body.kind === 'leadless' || body.evidence === 'inline-rows') {
    const text = identifier(part, body);

    if (text !== undefined) {
      return { text, ...orientationMark(part, body) };
    }

    if (body.kind === 'chip') {
      return { text: deviceCode(part) };
    }
  }

  return undefined;
};

export const estimatedMark = (part: Part, back: boolean): Mark | undefined => {
  const body = packageBody(part);
  const maximumLength = 64;

  if (!body || part.value.length > maximumLength) {
    return undefined;
  }

  const vertical = 90;
  const label = inscription(part, body);

  if (label?.text === undefined) {
    return undefined;
  }

  const rotation = body.height > body.width ? -vertical : 0;

  return {
    reference: part.reference,
    ...label,
    text: label.text,
    angle: (rotation - part.angle) * (back ? -1 : 1),
  };
};

const terminalEvidence = (
  board: Board,
  part: Part,
  body: Placement['body'],
): Placement['terminals'] => {
  if (part.estimatedTerminals) {
    return 'geometry';
  }

  if (part.models.some((id) => Boolean(board.meshes[id]?.terminalFinish))) {
    return 'reviewed-finish';
  }

  return body && body.kind !== 'neutral' && body.kind !== 'flex' ? 'package' : 'unknown';
};

/** Report what a part is. Its plain shape can stand for a type that the renderer cannot draw truly. */
const named = (part: Part, body: Placement['body']): Placement['body'] => {
  const { kind, type } = part.fit ?? {};

  return body && type !== undefined && body.kind === kind ? { ...body, kind: type } : body;
};

const resolve = (board: Board, part: Part, back: boolean): Placement => {
  const body = packageBody(part);
  const observed = board.markings.find((m) => m.reference === part.reference);
  const marking = observed ?? estimatedMark(part, back);
  const ink = marking ? 'estimated' : 'unknown';
  const fallback = body ? 'estimated' : 'unknown';

  return {
    body: named(part, body),
    shape: part.models.length > 0 ? 'step' : fallback,
    terminals: terminalEvidence(board, part, body),
    marking,
    ink: observed ? 'observed' : ink,
    finish: body?.kind ?? 'unknown',
    conflict: body?.kind === 'inductor' && /capacitor|(?:^|:)C_/iu.test(part.package),
  };
};

const placements = new WeakMap<
  Part,
  { marks: Board['markings']; meshes: Board['meshes']; back: boolean; value: Placement }
>();

export const resolvePlacement = (board: Board, part: Part, back: boolean): Placement => {
  const cached = placements.get(part);

  if (cached?.marks === board.markings && cached.meshes === board.meshes && cached.back === back) {
    return cached.value;
  }

  const value = resolve(board, part, back);

  placements.set(part, { marks: board.markings, meshes: board.meshes, back, value });

  return value;
};

export const printKey = (part: Part, mark: Mark | undefined, back: boolean): string => {
  if (!mark) {
    return part.package;
  }

  const angle = part.angle + (back ? -mark.angle : mark.angle);
  const body = mark.pinOne === undefined ? null : packageBody(part);
  const pin = body ? firstCorner(part, body) : undefined;
  const corner = pin ? [Math.sign(pin.x), Math.sign(pin.y)] : null;

  return JSON.stringify([part.package, mark.text, angle, mark.pinOne, corner]);
};
