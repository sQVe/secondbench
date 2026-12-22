import { footprintKey } from '../../core/board.ts';
import type { Board, Part, Pad } from '../../core/board.ts';
import { capOverlap, packageBody, bodyDepth } from './packages.ts';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Joint extends Point {
  readonly pad: Pad;
  readonly angle: number;
  readonly length: number;
  readonly depth: number;
  readonly contactLength: number;
  readonly width: number;
  readonly profile: 'termination' | 'fine' | 'socket' | 'standard';
}

export type Camera = Point & { readonly scale: number };

type PickPoint = Point & {
  readonly meshRef?: string;
  readonly terminal?: boolean;
  readonly estimatedPadId?: string;
};

const degrees = 180;

export const radians = (angle: number): number => (angle * Math.PI) / degrees;

const rotate = (point: Point, angle: number) => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  return { x: c * point.x - s * point.y, y: s * point.x + c * point.y };
};

export const local = (point: Point, origin: Point, angle: number): Point =>
  rotate({ x: point.x - origin.x, y: point.y - origin.y }, angle);

const contains = (rings: Board['outline'], point: Point) => {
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

export const leadHalfWidth = 0.375;
const leadFraction = { socket: 0.46, fine: 0.59, standard: 0.65 };
const seamTolerance = 1e-9;

const jointStyle = (body: NonNullable<ReturnType<typeof packageBody>>): Joint['profile'] =>
  body.core > 0 ? 'termination' : (body.lead ?? 'standard');

const jointRoot = (
  socket: boolean,
  center: Point,
  start: number,
  body: NonNullable<ReturnType<typeof packageBody>>,
) => {
  const x = body.offsetX ?? 0;

  const vertical =
    body.evidence === 'perimeter-rows'
      ? Math.abs(center.y - body.offset) > body.height / 2
      : (body.axis ?? Number(socket)) === 1;

  if (vertical) {
    const height = body.core || body.height;

    return { x: center.x, y: body.offset + (Math.sign(center.y - body.offset) * height) / 2 };
  }

  return { x: x + Math.sign(center.x - x) * start, y: center.y };
};

const extent = (pad: Pad, angle: number) => {
  const span = pad.outline.flat().map((point) => local(point, pad, -angle));
  const reach = Math.max(...span.map((point) => point.x));

  const breadth =
    Math.max(...span.map((point) => point.y)) - Math.min(...span.map((point) => point.y));

  return { reach, breadth };
};

// A single span across the pad must never bridge a cutout or a drill.
export const solidLand = (pad: Pad): boolean => {
  const [ring] = pad.outline;

  if (!ring || pad.outline.length !== 1 || pad.drill > 0) {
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

const fallbackLands = (part: Part) => {
  const matched = new Set(part.estimatedTerminals?.map((t) => t.padId));

  return part.pads.filter((pad) => !matched.has(pad.id) && solidLand(pad));
};

const concealed = (body: NonNullable<ReturnType<typeof packageBody>>, center: Point) => {
  const x = Math.abs(center.x - (body.offsetX ?? 0));
  const y = Math.abs(center.y - body.offset);

  if (body.kind === 'socket') {
    if (body.evidence === 'opposing-rows') {
      return false;
    }

    return body.axis === 0 ? x < body.width / 2 : y < body.height / 2;
  }

  const rows = body.evidence === 'opposing-rows' || body.evidence === 'perimeter-rows';

  return rows && x < body.width / 2 && y < body.height / 2;
};

const headingToPad = (
  root: Point,
  center: Point,
  body: NonNullable<ReturnType<typeof packageBody>>,
) => {
  if (Math.hypot(center.x - root.x, center.y - root.y) <= seamTolerance) {
    return body.axis === 1
      ? Math.atan2(center.y - body.offset, 0)
      : Math.atan2(0, center.x - (body.offsetX ?? 0));
  }

  return Math.atan2(center.y - root.y, center.x - root.x);
};

const inferJoints = (part: Part): Joint[] => {
  const body = packageBody(part);

  if (!body) {
    return [];
  }

  const passive = body.core > 0;
  const socket = body.kind === 'socket';

  if (!passive && !socket && body.kind !== 'chip') {
    return [];
  }

  const angle = radians(part.angle);
  const start = passive ? body.core / 2 : body.width / 2;
  const joints: Joint[] = [];

  const pads = fallbackLands(part);

  for (const pad of pads) {
    const center = local(pad, part, angle);

    if (concealed(body, center)) {
      continue;
    }

    const root = jointRoot(socket, center, start, body);
    const position = rotate(root, -angle);
    const jointAngle = headingToPad(root, center, body) - angle;
    const { reach, breadth } = extent(pad, jointAngle);
    const distance = Math.hypot(center.x - root.x, center.y - root.y);
    const profile = jointStyle(body);
    const across = body.axis === 1 ? body.width : body.height;
    const along = body.axis === 1 ? body.height : body.width;
    const width = profile === 'termination' ? across : breadth * leadFraction[profile];
    const contactLength = passive ? along / 2 - start : distance;

    joints.push({
      pad,
      profile,
      x: part.x + position.x,
      y: part.y + position.y,
      angle: jointAngle,
      width,
      length: distance + reach,
      depth: bodyDepth(body),
      contactLength,
    });
  }

  return joints;
};

const placements = new WeakMap<Part, readonly Joint[]>();

export const estimatedJoints = (part: Part): readonly Joint[] => {
  const cached = placements.get(part);

  if (cached) {
    return cached;
  }

  const joints = inferJoints(part);

  placements.set(part, joints);

  return joints;
};

const onJoint = (joint: Joint, point: Point) => {
  const { x, y } = local(point, joint, -joint.angle);

  const half = joint.profile === 'termination' ? joint.width / 2 : joint.width * leadHalfWidth;

  const start = joint.profile === 'termination' ? -capOverlap / 2 - seamTolerance : 0;

  return x >= start && x <= joint.contactLength && Math.abs(y) <= half;
};

const underBody = (part: Part, point: Point) => {
  const body = packageBody(part);

  if (!body) {
    return false;
  }

  const { x, y } = local(point, part, radians(part.angle));

  return (
    Math.abs(x - (body.offsetX ?? 0)) <= body.width / 2 &&
    Math.abs(y - body.offset) <= body.height / 2
  );
};

const exposedPad = (part: Part, point: Point) =>
  part.pads.find(
    (candidate) =>
      contains(candidate.outline, point) &&
      (candidate.slot
        ? !contains([candidate.slot], point)
        : Math.hypot(point.x - candidate.x, point.y - candidate.y) >= candidate.drill / 2),
  );

// This only excludes distant footprints. The original outlines, bodies and joints decide contact.
const reach = (part: Part) => {
  const body = packageBody(part);

  let radius = body
    ? Math.hypot(
        Math.abs(body.offsetX ?? 0) + body.width / 2,
        Math.abs(body.offset) + body.height / 2,
      )
    : 0;

  for (const pad of part.pads) {
    for (const ring of pad.outline) {
      for (const p of ring) {
        radius = Math.max(radius, Math.abs(p.x - part.x), Math.abs(p.y - part.y));
      }
    }
  }

  for (const joint of estimatedJoints(part)) {
    const root = Math.hypot(joint.x - part.x, joint.y - part.y);
    const span = Math.hypot(Math.max(joint.contactLength, capOverlap), joint.width / 2);

    radius = Math.max(radius, root + span);
  }

  const margin = 0.000001;

  return { part, radius: radius + margin };
};

const footprints = new WeakMap<Board['parts'], ReturnType<typeof reach>[]>();

const nearby = (board: Board, point: Point) => {
  let bounds = footprints.get(board.parts);

  if (!bounds) {
    bounds = board.parts.map(reach);
    footprints.set(board.parts, bounds);
  }

  const result: Part[] = [];

  for (const { part, radius } of bounds) {
    if (Math.abs(part.x - point.x) <= radius && Math.abs(part.y - point.y) <= radius) {
      result.push(part);
    }
  }

  return result;
};

const matchedPad = (part: Part, point: Point & { readonly terminal?: boolean }, id: string) => {
  if (point.terminal !== true) {
    return { part, pad: null };
  }

  const pin = part.estimatedTerminals?.some((t) => t.padId === id && t.pin === true);

  if (pin === true) {
    const contact = part.pads.find((p) => p.id === id && p.drill > 0 && contains(p.outline, point));

    return { part, pad: contact ?? null };
  }

  const pad = exposedPad(part, point);

  return { part, pad: pad?.id === id ? pad : null };
};

const jointAt = (part: Part, point: Point, technical: boolean) =>
  technical || part.estimatedTerminals
    ? undefined
    : estimatedJoints(part).find((candidate) => onJoint(candidate, point));

const overOpening = (board: Board, ref?: string) => {
  const part = board.parts.find((candidate) => footprintKey(candidate) === ref);

  return part ? { part, pad: null } : null;
};

const candidates = (board: Board, point: PickPoint) => {
  if (point.meshRef !== undefined) {
    return board.parts.filter((part) => footprintKey(part) === point.meshRef);
  }

  return point.terminal === false || point.estimatedPadId !== undefined
    ? board.parts
    : nearby(board, point);
};

export const pick = (
  board: Board,
  point: PickPoint,
  technical = false,
): { part: Part | null; pad: Pad | null } | null => {
  if (!contains(board.outline, point)) {
    return overOpening(board, point.meshRef);
  }

  const direct = technical || point.terminal === true;

  for (const part of candidates(board, point)) {
    if (point.terminal === false) {
      return { part, pad: null };
    }

    if (point.estimatedPadId !== undefined) {
      return matchedPad(part, point, point.estimatedPadId);
    }

    const pad = exposedPad(part, point);

    if (direct && pad) {
      return { part, pad };
    }

    const joint = jointAt(part, point, technical);

    if (joint) {
      return { part, pad: joint.pad };
    }

    if (underBody(part, point)) {
      return { part, pad: null };
    }

    if (pad) {
      return { part, pad };
    }
  }

  return { part: null, pad: null };
};

export const unproject = (camera: Camera, point: Point): Point => {
  return { x: (point.x - camera.x) / camera.scale, y: (point.y - camera.y) / camera.scale };
};

export const zoom = (camera: Camera, anchor: Point, scale: number): Camera => {
  const point = unproject(camera, anchor);

  return { x: anchor.x - point.x * scale, y: anchor.y - point.y * scale, scale };
};

export const drills = (board: Board): Board['mounts'] => board.mounts;

export const tipPixels = 5;

export const onTip = (probe: Point | null, point: Point, scale: number): boolean =>
  probe !== null && Math.hypot(probe.x - point.x, probe.y - point.y) * scale <= tipPixels;
