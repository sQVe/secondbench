import data from '../../../../boards/gm702b/board.json';
import type { Board, Pad, Part } from '../../../core/board.ts';
import type { Point } from '../geometry.ts';
import { rotate } from '../placement.ts';

interface Land {
  readonly number: string;
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
  readonly drill?: number;
}

interface Spot {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
}

const box = (x: number, y: number, width: number, height: number, angle: number) =>
  [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([across = 0, along = 0]) => {
    const corner = rotate({ x: (across * width) / 2, y: (along * height) / 2 }, -angle);

    return { x: x + corner.x, y: y + corner.y };
  });

/** Turn a point of a part into a point of the board. */
export const onBoard = ({ x, y, angle }: Spot, point: Point): Point => {
  const turned = rotate(point, (-angle * Math.PI) / 180);

  return { x: x + turned.x, y: y + turned.y };
};

/** Build a fitted part. The lands are in the axes of the part, and an ID joins reference and order. */
export const fitted = (
  part: Partial<Part>,
  lands: readonly Land[],
  fit: Partial<NonNullable<Part['fit']>>,
): Part => {
  const spot = { x: 30, y: 30, angle: 0, ...part };
  const reference = part.reference ?? 'X1';

  const pads = lands.map(({ width = 1.6, height = 1.6, drill = 0, ...land }, index): Pad => {
    const at = onBoard(spot, land);
    const outline = [box(at.x, at.y, width, height, (spot.angle * Math.PI) / 180)];

    return {
      ...at,
      width,
      height,
      drill,
      outline,
      number: land.number,
      net: 'N' + index,
      id: reference + '.' + index,
    };
  });

  return {
    ...spot,
    reference,
    package: 'Lab:Zed',
    value: '',
    models: [],
    mounted: true,
    pads,
    fit: {
      kind: 'neutral',
      evidence: 'case-fab',
      width: 6,
      height: 3,
      offsetX: 0,
      offset: 0,
      ...fit,
    },
    ...part,
  };
};

/** Lay parts on an empty board, on the front or on the back. A drilled pad shows on both faces. */
export const bench = (parts: readonly Part[], back = false): Board => {
  const plain = { vias: [], copper: [], nets: [], silk: [], openings: [] };

  const bare = parts.map(({ fit: _fit, ...part }) => ({
    ...part,
    mounted: false,
    pads: part.pads.filter((pad) => pad.drill > 0),
  }));

  return {
    ...data,
    ...plain,
    width: 60,
    height: 60,
    outline: [box(30, 30, 60, 60, 0)],
    mounts: [],
    markings: [],
    meshes: {},
    parts: back ? bare : [...parts],
    back: { ...data.back, ...plain, parts: back ? [...parts] : bare },
  };
};
