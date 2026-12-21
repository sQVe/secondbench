import { stdin, stdout } from 'node:process';
import { json } from 'node:stream/consumers';

import { Schema } from 'effect';

import { boardFace, boardSchema } from '../../src/core/board.ts';
import type { Board, Part } from '../../src/core/board.ts';
import { estimatedMark } from '../../src/ui/render/markings.ts';
import { packageBody } from '../../src/ui/render/packages.ts';
import { solderJoints } from '../../src/ui/render/solder.ts';
import { populate } from '../../src/ui/render/surface.ts';
import { overlaps, probeSchema, sample } from './audit.ts';

const resolve = (board: Board, back: boolean) => {
  const face = boardFace(board, back);
  const assembly = populate(face, back);
  const plan = solderJoints(face, assembly.models);
  const joints = new Map(plan.map((joint) => [joint.pad.id, joint]));
  const marks = new Map(face.markings.map((mark) => [mark.reference, mark]));

  const measure = (part: Part) => {
    const body = packageBody(part);
    const observed = marks.get(part.reference);
    const mark = observed ?? estimatedMark(part, back);
    const feet: string[] = [];
    const fallback: string[] = [];

    for (const pad of part.pads) {
      const joint = joints.get(pad.id);

      if (joint) {
        const ids = joint.foot ? feet : fallback;

        ids.push(pad.id);
      }
    }

    return {
      family: body?.kind ?? null,
      evidence: body?.evidence,
      marking: mark ? { text: mark.text, source: observed ? 'observed' : 'estimated' } : null,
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
