import { BoxGeometry } from 'three';
import type { BufferGeometry } from 'three';

import type { Pad, Part } from '../../../core/board.ts';
import type { Joint, Point } from '../geometry.ts';
import { holdsPart } from '../lands.ts';
import { underCase } from '../openings.ts';
import { bodyDepth, packageBody } from '../parts/packages.ts';
import { nearestWall } from './feet.ts';

type Body = NonNullable<ReturnType<typeof packageBody>>;

const leadless = new Set(['leadless', 'crystal', 'led', 'sensor', 'module']);
const wound = new Set(['inductor', 'capacitor']);

// A module with known solder lands already draws the contacts in its own edge.
const hasFlushContacts = ({ kind, evidence, solderIds }: Body) => {
  const listed = evidence === 'bottom-lands' ? wound : leadless;

  return solderIds === undefined && listed.has(kind);
};

const rounding = 1e-9;
// Half the width of the line that draws a case.
const halfLine = 0.05;
const lineTolerance = halfLine + rounding;
const acrossFraction = 0.8;
const heightFraction = 0.25;
const seat = 0.1;
// The corners of a case are rounded, so its walls end just before them.
const corner = 0.08;

const alongWall = (body: Body, vertical: boolean, outline: readonly Point[]) => {
  const middle = vertical ? (body.offsetX ?? 0) : body.offset;
  const limit = (vertical ? body.width : body.height) / 2 - corner;
  const values = outline.map((p) => (vertical ? p.x : p.y));
  const start = Math.min(...values);
  const end = Math.max(...values);
  const spare = ((end - start) * (1 - acrossFraction)) / 2;
  const low = Math.max(start + spare, middle - limit);
  const high = Math.min(end - spare, middle + limit);

  return { center: (low + high) / 2, width: high - low };
};

/**
 * Find the metal that shows in the wall of a part without leads. A land that ends beneath the case
 * solders to a contact on its underside, so nothing shows there.
 */
export const flushContact = (
  part: Part,
  pad: Pad,
  outline: readonly Point[],
): { root: Point; angle: number; width: number; depth: number } | undefined => {
  const body = packageBody(part);
  const named = pad.number !== '' && !holdsPart(pad, part) && part.fit?.thermalId !== pad.id;

  if (!body || !named || !hasFlushContacts(body)) {
    return undefined;
  }

  const { vertical, sign, start, past, inner } = nearestWall(body, outline, lineTolerance);
  const { center, width } = alongWall(body, vertical, outline);
  const at = (reach: number) => (vertical ? { x: center, y: reach } : { x: reach, y: center });

  const apart = past < -lineTolerance || inner > lineTolerance;

  if (apart || width <= 0 || !underCase(body, at(start - sign * seat))) {
    return undefined;
  }

  return {
    root: at(start),
    angle: vertical ? Math.atan2(sign, 0) : Math.atan2(0, sign),
    width,
    depth: bodyDepth(body) * heightFraction,
  };
};

const buried = 0.1;
const proud = 0.012;

/** A plate that lies in the wall, with its foot on the board. */
export const flushPlate = ({ width, depth }: Joint): BufferGeometry =>
  new BoxGeometry(buried + proud, width, depth).translate((proud - buried) / 2, 0, depth / 2);
