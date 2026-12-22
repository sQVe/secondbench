import { stdin, stdout } from 'node:process';
import { json } from 'node:stream/consumers';

import { Schema } from 'effect';

import { boardFace, boardSchema } from '../../src/core/board.ts';
import type { Board, Part } from '../../src/core/board.ts';
import { headerPins } from '../../src/ui/render/headers.ts';
import { resolvePlacement } from '../../src/ui/render/markings.ts';
import { radians } from '../../src/ui/render/placement.ts';
import { populate } from '../../src/ui/render/surface.ts';
import { overlaps, probeSchema, sample } from './audit.ts';

const resolve = (board: Board, back: boolean) => {
  const face = boardFace(board, back);
  const assembly = populate(face, back);
  const plan = assembly.joints;
  const visual = new Set(assembly.inferred.map((d) => d.pad.id));
  const joints = new Map(plan.map((joint) => [joint.pad.id, joint]));

  const measure = (part: Part) => {
    const info = resolvePlacement(face, part, back);
    const { body, marking: mark } = info;
    const feet: string[] = [];
    const fallback: string[] = [];
    const directions: number[] = [];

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
      deposits: part.pads.filter((p) => visual.has(p.id)).map((p) => p.id),
      family: body?.kind ?? null,
      size: body ? [body.width, body.height] : null,
      directions,
      bends: headerPins(part).map((pin) => pin.row),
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
