import { stdin, stdout } from 'node:process';
import { json } from 'node:stream/consumers';

import { Schema } from 'effect';
import { Vector3 } from 'three';

import { boardFace, boardSchema } from '../../src/core/board.ts';
import type { Board, Part } from '../../src/core/board.ts';
import { headerPins } from '../../src/ui/render/parts/headers.ts';
import { resolvePlacement } from '../../src/ui/render/parts/markings.ts';
import { packageBody } from '../../src/ui/render/parts/packages.ts';
import { local, radians } from '../../src/ui/render/placement.ts';
import { populate } from '../../src/ui/render/surface.ts';
import { overlaps, probeSchema, sample } from './audit.ts';

type Pin = ReturnType<typeof headerPins>[number];

/** Tell whether a pin stands between the walls of a socket that opens upward. */
const insideSocket = ({ part, pose, width }: Pin) => {
  const body = packageBody(part);
  const opensUpward = ['vertical-grid', 'top-entry'].includes(body?.evidence ?? '');

  if (body?.kind !== 'socket' || !opensUpward) {
    return false;
  }

  const { x, y } = new Vector3().setFromMatrixPosition(pose);
  const place = local({ x, y: -y }, part, radians(part.angle));
  const across = Math.abs(place.x - (body.offsetX ?? 0)) + width / 2;
  const along = Math.abs(place.y - body.offset) + width / 2;

  return across < body.width / 2 && along < body.height / 2;
};

const resolve = (board: Board, back: boolean) => {
  const face = boardFace(board, back);
  const assembly = populate(face, back, boardFace(board, !back).parts);
  const plan = assembly.joints;
  const visual = new Set(assembly.inferred.map((d) => d.pad.id));
  const joints = new Map(plan.map((joint) => [joint.pad.id, joint]));

  const measure = (part: Part) => {
    const info = resolvePlacement(face, part, back);
    const { body, marking: mark } = info;
    const feet: string[] = [];
    const fallback: string[] = [];
    const directions: number[] = [];
    const pins = headerPins(part, face.parts);

    for (const pad of part.pads) {
      const joint = joints.get(pad.id);

      if (joint) {
        const ids = joint.foot ? feet : fallback;

        ids.push(pad.id);

        if (!joint.foot) {
          directions.push(joint.angle + radians(part.angle));
        }
      }
    }

    return {
      back,
      ...(part.fit?.corrected === true ? { answered: true } : {}),
      deposits: part.pads.filter((p) => visual.has(p.id)).map((p) => p.id),
      family: body?.kind ?? null,
      size: body ? [body.width, body.height] : null,
      directions,
      bends: pins.filter((pin) => !insideSocket(pin)).map((pin) => pin.row),
      bendsWithSocketPins: pins.map((pin) => pin.row),
      finish: info.finish,
      terminals: info.terminals,
      conflict: info.conflict,
      evidence: body?.evidence,
      marking: mark ? { text: mark.text, source: info.ink } : null,
      feet,
      fallback,
    };
  };

  return { assembly, parts: face.parts.map(measure), review: overlaps(face, assembly) };
};

const input: unknown = await json(stdin);
const request = Schema.Struct({ board: boardSchema, probes: Schema.Array(probeSchema) });
const { board, probes } = Schema.decodeUnknownSync(request)(input);
const front = resolve(board, false);
const rear = resolve(board, true);
const rays = sample(board, front.assembly, rear.assembly, probes);

stdout.write(
  JSON.stringify({
    faces: [front.parts, rear.parts],
    audit: { front: front.review, back: rear.review, rays },
  }),
);
