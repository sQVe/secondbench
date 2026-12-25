import { boardviewPads, exposedRings, footprintKey, surfacePads } from '../../core/board.ts';
import type { Board, Part, Pad } from '../../core/board.ts';
import {
  contains,
  distance as edgeDistance,
  onPad,
  primaryPad,
  sharesTerminal,
  solidLand,
} from './lands.ts';
import { underCase } from './openings.ts';
import { capOverlap, packageBody, bodyDepth, grounded, raised } from './parts/packages.ts';
import { local, radians, rotate } from './placement.ts';
import { flushContact } from './solder/flush.ts';
import { exposedToe, hasToes, insetLand } from './solder/toes.ts';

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
  readonly profile: 'termination' | 'fine' | 'socket' | 'standard' | 'flush';
  readonly padOwner?: string;
}

export type Camera = Point & { readonly scale: number };

export type PickPoint = Point & {
  readonly leadPadId?: string;
  readonly metalPadId?: string;
  readonly meshRef?: string;
  readonly terminal?: boolean;
  readonly estimatedPadId?: string;
};

export const leadHalfWidth = 0.375;
const leadFraction = { socket: 0.46, fine: 0.59, standard: 0.65 };
const seamTolerance = 1e-9;
// KiCad rounds vertices and pad centers independently to its nanometre grid.
const boundaryTolerance = 0.000002;

const jointStyle = (
  body: NonNullable<ReturnType<typeof packageBody>>,
): Exclude<Joint['profile'], 'flush'> =>
  body.core > 0 ? 'termination' : (body.lead ?? 'standard');

/** Tell whether a lead leaves the case through its top or bottom wall instead of its left or right. */
const isVertical = (
  body: NonNullable<ReturnType<typeof packageBody>>,
  center: Point,
  socket: boolean,
) =>
  body.evidence === 'perimeter-rows'
    ? Math.abs(center.y - body.offset) >= body.height / 2 - seamTolerance
    : (body.axis ?? Number(socket)) === 1;

const jointRoot = (
  socket: boolean,
  center: Point,
  start: number,
  body: NonNullable<ReturnType<typeof packageBody>>,
) => {
  const x = body.offsetX ?? 0;

  if (isVertical(body, center, socket)) {
    const height = body.core || body.height;

    return { x: center.x, y: body.offset + (Math.sign(center.y - body.offset) * height) / 2 };
  }

  return { x: x + Math.sign(center.x - x) * start, y: center.y };
};

const extent = (pad: Pad, angle: number) => {
  const span = exposedRings(pad)
    .flat()
    .map((point) => local(point, pad, -angle));

  const reach = Math.max(...span.map((point) => point.x));

  const breadth =
    Math.max(...span.map((point) => point.y)) - Math.min(...span.map((point) => point.y));

  return { reach, breadth };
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

  const rows = ['opposing-rows', 'perimeter-rows', 'dimensioned-rows'].includes(
    body.evidence ?? '',
  );

  return rows && x < body.width / 2 && y < body.height / 2;
};

const headingToPad = (
  socket: boolean,
  root: Point,
  center: Point,
  body: NonNullable<ReturnType<typeof packageBody>>,
) => {
  if (body.core > 0 || Math.hypot(center.x - root.x, center.y - root.y) <= seamTolerance) {
    return isVertical(body, center, socket)
      ? Math.atan2(center.y - body.offset, 0)
      : Math.atan2(0, center.x - (body.offsetX ?? 0));
  }

  return Math.atan2(center.y - root.y, center.x - root.x);
};

const toeJoints = (part: Part, pads: readonly Pad[]): Joint[] => {
  const angle = radians(part.angle);
  const results: Joint[] = [];
  const body = packageBody(part);
  const depth = body ? bodyDepth(body) : 0;

  for (const pad of pads) {
    const center = local(pad, part, angle);

    const outline = exposedRings(pad)
      .flat()
      .map((p) => local(p, part, angle));

    const toe = exposedToe(part, pad, center, outline);

    if (toe) {
      const root = rotate(toe.root, -angle);

      results.push({
        pad,
        profile: 'fine',
        padOwner: footprintKey(part),
        x: part.x + root.x,
        y: part.y + root.y,
        angle: toe.angle - angle,
        width: toe.width,
        length: toe.length,
        contactLength: 0,
        depth,
      });
    }
  }

  return results;
};

const flushJoints = (part: Part, pads: readonly Pad[]): Joint[] => {
  const angle = radians(part.angle);

  return pads.flatMap((pad): Joint[] => {
    const outline = exposedRings(pad)
      .flat()
      .map((p) => local(p, part, angle));

    const contact = flushContact(part, pad, outline);

    if (!contact) {
      return [];
    }

    const root = rotate(contact.root, -angle);

    return [
      {
        pad,
        profile: 'flush',
        padOwner: footprintKey(part),
        x: part.x + root.x,
        y: part.y + root.y,
        angle: contact.angle - angle,
        width: contact.width,
        length: 0,
        contactLength: 0,
        depth: contact.depth,
      },
    ];
  });
};

const inferJoints = (part: Part, pads: readonly Pad[]): Joint[] => {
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

  for (const pad of pads) {
    const center = local(pad, part, angle);

    if (concealed(body, center)) {
      continue;
    }

    const root = jointRoot(socket, center, start, body);
    const position = rotate(root, -angle);
    const heading = headingToPad(socket, root, center, body);
    const jointAngle = heading - angle;
    const { reach, breadth } = extent(pad, jointAngle);

    // A wide pad can have its center under the core, behind the end cap.
    const distance =
      (center.x - root.x) * Math.cos(heading) + (center.y - root.y) * Math.sin(heading);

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
      length: Math.max(distance + reach, contactLength),
      depth: bodyDepth(body),
      contactLength,
    });
  }

  return joints;
};

/** Tell whether a land ends beneath a chip, as one that only cools it does. */
const beneathChip = (part: Part, pad: Pad) => {
  const body = packageBody(part);
  const angle = radians(part.angle);
  const outline = exposedRings(pad).flat();

  return (
    body?.kind === 'chip' && outline.every((point) => underCase(body, local(point, part, angle)))
  );
};

const placements = new WeakMap<Part, readonly Joint[]>();

export const estimatedJoints = (part: Part): readonly Joint[] => {
  const cached = placements.get(part);

  if (cached) {
    return cached;
  }

  const base = grounded(part);
  const pads = fallbackLands(base);
  const toes = base.models.length === 0 && hasToes(base);
  const inset = pads.filter((pad) => toes || insetLand(base, pad));

  const leads = [
    ...inferJoints(
      base,
      pads.filter((pad) => !inset.includes(pad) && !beneathChip(base, pad)),
    ),
    ...toeJoints(base, inset),
  ];

  const drawn = new Set(leads.map((joint) => joint.pad));
  const flush = base.models.length === 0 ? pads.filter((pad) => !drawn.has(pad)) : [];
  const joints = [...leads, ...flushJoints(base, flush)];

  placements.set(part, joints);

  return joints;
};

const onJoint = (joint: Joint, point: Point) => {
  if (joint.padOwner !== undefined) {
    return false;
  }

  const { x, y } = local(point, joint, -joint.angle);

  const half = joint.profile === 'termination' ? joint.width / 2 : joint.width * leadHalfWidth;

  const start = joint.profile === 'termination' ? -capOverlap / 2 - seamTolerance : 0;

  if (x < start || Math.abs(y) > half || x > joint.contactLength + seamTolerance) {
    return false;
  }

  return x <= joint.contactLength || onPad(joint.pad, point);
};

const underBody = (part: Part, point: Point) => {
  const body = packageBody(grounded(part));

  if (!body) {
    return false;
  }

  return underCase(body, local(point, part, radians(part.angle)));
};

const overhead = (part: Part) => {
  const body = packageBody(part);

  return body !== null && raised(body);
};

const onOpening = (pad: Pad, point: Point) => {
  const exposed = !pad.exposed || contains(pad.exposed, point);

  return exposed && onPad(pad, point);
};

const exposedPad = (part: Part, point: Point) =>
  surfacePads(part).find((pad) => onOpening(pad, point));

// This only excludes distant footprints. The original outlines, bodies and joints decide contact.
const reach = (part: Part) => {
  const body = packageBody(grounded(part));

  let radius = body
    ? Math.hypot(
        Math.abs(body.offsetX ?? 0) + body.width / 2,
        Math.abs(body.offset) + body.height / 2,
      )
    : 0;

  for (const pad of boardviewPads(part)) {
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

  return { part, radius: radius + boundaryTolerance };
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

const matchedPad = (part: Part, point: PickPoint, id: string) => {
  if (point.terminal !== true) {
    return { part, pad: null };
  }

  const pin = part.estimatedTerminals?.some((t) => t.padId === id && t.pin === true);

  if (pin === true) {
    const contact = part.pads.find((p) => p.id === id && p.drill > 0 && contains(p.outline, point));

    return { part, pad: contact ?? null };
  }

  // A flush contact stands just outside a land that ends at the wall.
  const reached = (land: Pad) => point.leadPadId === id || onOpening(land, point);
  const pad = surfacePads(part).find((land) => land.id === id && reached(land));

  return { part, pad: pad ?? null };
};

const jointAt = (part: Part, point: Point) =>
  part.estimatedTerminals
    ? undefined
    : estimatedJoints(part).find((candidate) => onJoint(candidate, point));

const overOpening = (board: Board, ref?: string) => {
  const part = board.parts.find((candidate) => footprintKey(candidate) === ref);

  return part ? { part, pad: null } : null;
};

const machinedAway = (board: Board, point: Point) =>
  board.mounts.some((hole) =>
    hole.slot
      ? contains([hole.slot], point)
      : (point.x - hole.x) ** 2 + (point.y - hole.y) ** 2 < hole.radius ** 2,
  );

const throughPin = (part: Part, point: PickPoint) =>
  point.terminal === true &&
  part.estimatedTerminals?.some((t) => t.pin === true && t.padId === point.estimatedPadId) === true;

const candidates = (board: Board, point: PickPoint) => {
  if (point.meshRef !== undefined) {
    return board.parts.filter((part) => footprintKey(part) === point.meshRef);
  }

  return point.terminal === false || point.estimatedPadId !== undefined
    ? board.parts
    : nearby(board, point);
};

// Inspect the last painted land even when it sits under a different footprint.
const inspectDrawing = (parts: readonly Part[], point: Point) => {
  let body: Part | null = null;

  for (const part of parts.toReversed()) {
    const pad = boardviewPads(part).findLast((land) => onPad(land, point));

    if (pad) {
      return { part, pad };
    }

    // A part beneath a raised board is the closer match for its own place in the drawing.
    const open = !body || overhead(body);

    if (open && underBody(part, point)) {
      body = part;
    }
  }

  return { part: body, pad: null };
};

const identifySurface = (parts: readonly Part[], point: PickPoint) => {
  for (const part of parts) {
    if (point.terminal === false) {
      return { part, pad: null };
    }

    if (point.estimatedPadId !== undefined) {
      return matchedPad(part, point, point.estimatedPadId);
    }

    const pad = exposedPad(part, point);

    if (point.terminal === true && pad) {
      return { part, pad };
    }

    const joint = jointAt(part, point);

    if (joint) {
      return { part, pad: joint.pad };
    }

    // A hit on a raised board names its mesh. Any other hit met the surface beneath it.
    if (!overhead(part) && underBody(part, point)) {
      return { part, pad: null };
    }

    if (pad) {
      return { part, pad };
    }
  }

  return { part: null, pad: null };
};

const competingLand = (pad: Pad, point: Point) =>
  onOpening(pad, point) ||
  exposedRings(pad).some((ring) => edgeDistance(point, ring) <= boundaryTolerance);

const landsAt = (board: Board, point: Point) =>
  nearby(board, point).flatMap((part) =>
    surfacePads(part).filter((pad) => competingLand(pad, point)),
  );

// A drawn mask opening is not a terminal, so it never stands in for one of the part's own pads.
const oneTerminal = (part: Part, lands: readonly Pad[]) =>
  lands.every((land) => part.pads.includes(land)) && sharesTerminal(lands);

const reachablePad = (board: Board, point: PickPoint, part: Part, pad: Pad) => {
  const lands = landsAt(board, point);
  const rivals = lands.filter((land) => land !== pad);

  if (rivals.length > 0 && !oneTerminal(part, [pad, ...rivals])) {
    return null;
  }

  const touched = lands.filter((land) => onOpening(land, point));

  // A lead can arch over the mask. Only a hit on its own metal can cross the rim.
  if (point.leadPadId !== undefined) {
    const owners = [pad, ...touched];

    if (!owners.some((land) => land.id === point.leadPadId)) {
      return null;
    }
  } else if (pad.exposed && !contains(pad.exposed, point)) {
    return null;
  }

  // A pin or an arching lead can be hit beside its own land. It still belongs to that pad.
  return touched.includes(pad) ? primaryPad(touched) : pad;
};

const identify = (board: Board, point: PickPoint, technical: boolean) => {
  const parts = candidates(board, point);

  return technical && point.terminal === undefined
    ? inspectDrawing(parts, point)
    : identifySurface(parts, point);
};

// Drawn metal that names a pad keeps clear of every other contact, also past the edge of the board.
const onMetal = (board: Board, { meshRef, metalPadId }: PickPoint) => {
  if (metalPadId === undefined) {
    return undefined;
  }

  for (const part of board.parts.filter((candidate) => footprintKey(candidate) === meshRef)) {
    const pad = part.pads.find(({ id }) => id === metalPadId);

    if (pad) {
      return { part, pad };
    }
  }

  return undefined;
};

const pickSurface = (
  board: Board,
  point: PickPoint,
  technical = false,
): { part: Part | null; pad: Pad | null } | null => {
  if (!contains(board.outline, point)) {
    return overOpening(board, point.meshRef);
  }

  const hit = identify(board, point, technical);
  const checkDrill = board.milling ?? hit.pad;
  const pin = hit.part !== null && throughPin(hit.part, point);

  if (checkDrill && !pin && machinedAway(board, point)) {
    return board.milling ? overOpening(board, point.meshRef) : { part: hit.part, pad: null };
  }

  if (!hit.part || !hit.pad || technical) {
    return hit;
  }

  return { part: hit.part, pad: reachablePad(board, point, hit.part, hit.pad) };
};

export const pick = (
  board: Board,
  point: PickPoint,
  technical = false,
): { part: Part | null; pad: Pad | null } | null =>
  onMetal(board, point) ?? pickSurface(board, point, technical);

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
