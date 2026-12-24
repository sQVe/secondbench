import { exposedRings, footprintKey } from '../../../core/board.ts';
import type { Pad, Part } from '../../../core/board.ts';
import type { Joint, Point } from '../geometry.ts';
import { solidLand } from '../lands.ts';
import { packageBody } from '../parts/packages.ts';
import { terminalSets } from '../parts/step.ts';
import type { StepMesh } from '../parts/step.ts';
import { local, radians } from '../placement.ts';

type Vertex = Point & { readonly z: number };

interface Foot {
  left: number;
  right: number;
  bottom: number;
  top: number;
  rise: number;
}

export type WetJoint = Joint & { readonly foot?: Foot };

const precision = 5;
const rounded = (value: number) => Number(value.toFixed(precision));

const footprint = (points: readonly Vertex[], part: Part, pad: Pad): WetJoint | undefined => {
  const angle = radians(part.angle);
  const center = local(pad, part, angle);

  const outline = exposedRings(pad)
    .flat()
    .map((p) => local(p, pad, angle));

  const halfX = Math.max(...outline.map((p) => p.x));
  const halfY = Math.max(...outline.map((p) => p.y));

  const metal = points
    .map((p) => ({ x: p.x - center.x, y: p.y + center.y, z: p.z }))
    .filter((p) => Math.abs(p.x) <= halfX && Math.abs(p.y) <= halfY);

  if (metal.length === 0) {
    return undefined;
  }

  const xs = metal.map((p) => p.x);
  const ys = metal.map((p) => p.y);
  const zs = metal.map((p) => p.z);
  const clearance = 0.04;

  const foot = {
    left: rounded(Math.min(...xs)),
    right: rounded(Math.max(...xs)),
    bottom: rounded(Math.min(...ys)),
    top: rounded(Math.max(...ys)),
    rise: rounded(Math.max(...zs)),
  };

  if (Math.min(...zs) > clearance || foot.left === foot.right || foot.bottom === foot.top) {
    return undefined;
  }

  return {
    x: pad.x,
    y: pad.y,
    padOwner: footprintKey(part),
    angle: -angle,
    pad,
    profile: 'socket',
    foot,
    width: 1,
    length: 1,
    depth: foot.rise,
    contactLength: 0,
  };
};

const addFeet = (
  joints: Map<string, WetJoint>,
  points: readonly Vertex[],
  part: Part,
  padId?: string,
) => {
  for (const pad of part.pads.filter(solidLand)) {
    if (padId !== undefined && pad.id !== padId) {
      continue;
    }

    const joint = footprint(points, part, pad);

    if (joint) {
      joints.set(pad.id, joint);
    }
  }
};

export const contactJoints = (models: readonly StepMesh[]): Map<string, WetJoint> => {
  const joints = new Map<string, WetJoint>();

  for (const mesh of models) {
    for (const { part, points, padId } of terminalSets(mesh)) {
      const body = packageBody(part);

      const procedural = body !== null && body.kind !== 'socket' && body.kind !== 'chip';

      if (padId === undefined && procedural) {
        continue;
      }

      addFeet(joints, points, part, padId);
    }
  }

  return joints;
};
