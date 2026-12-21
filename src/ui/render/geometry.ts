import board from '../../../boards/gm702b/front.json';

export interface Point {
  readonly x: number;
  readonly y: number;
}

type Part = (typeof board.parts)[number];

type Pad = Part['pads'][number];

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
