import board from '../../../boards/gm702b/front.json';

export interface Point {
  readonly x: number;
  readonly y: number;
}

type Part = (typeof board.parts)[number];

type Pad = Part['pads'][number];

export interface Joint extends Point {
  readonly pad: Pad;
  readonly vertical: boolean;
  readonly direction: number;
  readonly length: number;
  readonly contactLength: number;
  readonly width: number;
  readonly passive: boolean;
}

export type Camera = Point & { readonly scale: number };

export { board };

const quarterTurn = 90;

export const estimatedBody = (
  part: Part,
): (Point & { kind: string; width: number; height: number }) | null => {
  const body = part.estimatedBody;

  if (!body) {
    return null;
  }

  const direction = Math.sign(part.angle);
  const rotated = Math.abs(part.angle) === quarterTurn;

  return {
    kind: body.kind,
    x: part.x + direction * body.offset,
    y: part.y,
    width: rotated ? body.height : body.width,
    height: rotated ? body.width : body.height,
  };
};

const leadFraction = 0.6;
const toeFraction = 0.23;

export const coreWidth = 1.04;

export const estimatedJoints = (part: Part): Joint[] => {
  const body = estimatedBody(part);

  if (!body) {
    return [];
  }

  const passive = ['resistor', 'capacitor', 'led'].includes(body.kind);

  if (!passive && body.kind !== 'chip') {
    return [];
  }

  const vertical = passive && body.height > body.width;
  const start = passive ? coreWidth / 2 : body.width / 2;

  const halfBody = Math.max(body.width, body.height) / 2;

  return part.pads.map((pad) => {
    const delta = vertical ? pad.y - body.y : pad.x - body.x;
    const direction = Math.sign(delta);
    const reach = vertical ? pad.height : pad.width;
    const toe = passive ? reach / 2 : reach * toeFraction;

    return {
      pad,
      vertical,
      direction,
      passive,
      x: vertical ? pad.x : body.x + direction * start,
      y: vertical ? body.y + direction * start : pad.y,
      width: passive ? Math.min(body.width, body.height) : pad.height * leadFraction,
      length: Math.abs(delta) + toe - start,
      contactLength: (passive ? halfBody : Math.abs(delta)) - start,
    };
  });
};

const onJoint = (joint: Joint, point: Point) => {
  const x = point.x - joint.x;
  const y = point.y - joint.y;
  const along = (joint.vertical ? y : x) * joint.direction;
  const across = joint.vertical ? x : y;

  return along >= 0 && along <= joint.contactLength && Math.abs(across) <= joint.width / 2;
};

const touches = (pad: Pad, point: Point) => {
  const x = Math.abs(point.x - pad.x);
  const y = Math.abs(point.y - pad.y);
  const cornerX = Math.max(0, x - pad.width / 2 + pad.radius);
  const cornerY = Math.max(0, y - pad.height / 2 + pad.radius);

  return Math.hypot(x, y) >= pad.drill / 2 && Math.hypot(cornerX, cornerY) <= pad.radius;
};

export const pick = (point: Point): { part: Part | null; pad: Pad | null } | null => {
  if (point.x < 0 || point.x > board.width) {
    return null;
  }

  if (point.y < 0 || point.y > board.height) {
    return null;
  }

  for (const part of board.parts) {
    const joint = estimatedJoints(part).find((candidate) => onJoint(candidate, point));

    if (joint) {
      return { part, pad: joint.pad };
    }

    const body = estimatedBody(part);

    if (
      body &&
      Math.abs(point.x - body.x) <= body.width / 2 &&
      Math.abs(point.y - body.y) <= body.height / 2
    ) {
      return { part, pad: null };
    }

    const pad = part.pads.find((candidate) => touches(candidate, point));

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

export const drills = (): readonly (Point & { radius: number })[] => [
  ...board.mounts,
  ...board.parts.flatMap((part) =>
    part.pads
      .filter((pad) => pad.drill > 0)
      .map((pad) => ({ x: pad.x, y: pad.y, radius: pad.drill / 2 })),
  ),
];

export const tipPixels = 5;

export const onTip = (probe: Point | null, point: Point, scale: number): boolean =>
  probe !== null && Math.hypot(probe.x - point.x, probe.y - point.y) * scale <= tipPixels;
