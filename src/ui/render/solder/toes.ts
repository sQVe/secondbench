import type { Pad, Part } from '../../../core/board.ts';
import type { Point } from '../geometry.ts';
import { holdsPart } from '../lands.ts';
import { packageBody } from '../parts/packages.ts';
import { local, radians } from '../placement.ts';
import { footWall, hasFeet } from './feet.ts';

type Body = NonNullable<ReturnType<typeof packageBody>>;

const twoSided = new Set([
  'diode-frame',
  'power-tab',
  'four-lands',
  'paired-array',
  'vertical-grid',
  'shrouded-grid',
  'tactile-frame',
]);

const oneSided = new Set([
  'shield-fab',
  'socket-lip',
  'type-a-shell',
  'type-c-shell',
  'micro-b-shell',
  'card-frame',
]);

/** A lead cannot reach a land centered under its own case, so only the toe beyond it shows. */
export const insetLand = (part: Part, pad: Pad): boolean => {
  const body = packageBody(part);

  // Fitted rows already leave out the lands under their case.
  const fitted = part.pads.length !== 2 && body?.evidence !== undefined;

  if (body?.kind !== 'chip' || part.models.length > 0 || fitted) {
    return false;
  }

  const vertical = body.axis === 1;
  const half = (vertical ? body.height : body.width) / 2;
  const center = vertical ? body.offset : (body.offsetX ?? 0);
  const seamTolerance = 1e-9;
  const position = local(pad, part, radians(part.angle));

  const along = vertical ? position.y : position.x;

  return Math.abs(along - center) <= half + seamTolerance;
};

const drawnToes = (part: Part) => {
  const evidence = packageBody(part)?.evidence ?? '';

  return part.estimatedTail !== undefined || twoSided.has(evidence) || oneSided.has(evidence);
};

export const hasToes = (part: Part): boolean => drawnToes(part) || hasFeet(part);

const direction = (evidence: string, opening: number, delta: number, pad: Pad) => {
  if (!oneSided.has(evidence)) {
    return Math.sign(delta);
  }

  if (holdsPart(pad)) {
    return 0;
  }

  return evidence === 'card-frame' ? opening : -opening;
};

const minimumToe = 0.06;
const acrossFraction = 0.64;

const caseEdge = (body: Body, center: Point, pad: Pad) => {
  const vertical = body.axis === 1;
  const x = body.offsetX ?? 0;
  const along = vertical ? center.y - body.offset : center.x - x;
  const across = vertical ? center.x - x : center.y - body.offset;
  const limit = (vertical ? body.width : body.height) / 2;
  const sign = direction(body.evidence ?? '', body.opening ?? 1, along, pad);

  if (sign === 0 || Math.abs(across) > limit) {
    return undefined;
  }

  const start = (vertical ? body.offset : x) + (sign * (vertical ? body.height : body.width)) / 2;

  return { vertical, sign, start };
};

const origin = (part: Part, center: Point, pad: Pad, outline: Point[]) => {
  if (part.estimatedTail) {
    const { axis, start } = part.estimatedTail;
    const vertical = axis === 1;
    const position = vertical ? center.y : center.x;

    return { vertical, start, sign: Math.sign(position - start) };
  }

  if (!drawnToes(part) && hasFeet(part)) {
    return footWall(part, pad, center, outline);
  }

  const body = packageBody(part);

  return body ? caseEdge(body, center, pad) : undefined;
};

export const exposedToe = (
  part: Part,
  pad: Pad,
  center: Point,
  outline: Point[],
): { root: Point; angle: number; length: number; width: number } | undefined => {
  const edge = origin(part, center, pad, outline);

  if (!edge) {
    return undefined;
  }

  const { vertical, start, sign } = edge;
  const along = outline.map((p) => ((vertical ? p.y : p.x) - start) * sign);
  const across = outline.map((p) => (vertical ? p.x : p.y));
  const length = Math.max(...along);
  const width = (Math.max(...across) - Math.min(...across)) * acrossFraction;

  if (length < minimumToe || width <= 0) {
    return undefined;
  }

  const root = vertical ? { x: center.x, y: start } : { x: start, y: center.y };
  const angle = vertical ? Math.atan2(sign, 0) : Math.atan2(0, sign);

  return { root, angle, length, width };
};
