import { stdin, stdout } from 'node:process';
import { json } from 'node:stream/consumers';

import { Schema } from 'effect';

import { boardFace, boardSchema } from '../../src/core/board.ts';
import type { Board, Part } from '../../src/core/board.ts';
import { estimatedMark } from '../../src/ui/render/markings.ts';
import { packageBody } from '../../src/ui/render/packages.ts';
import { solderJoints } from '../../src/ui/render/solder.ts';
import { stepMeshes } from '../../src/ui/render/step.ts';

const resolve = (board: Board, back: boolean) => {
  const face = boardFace(board, back);
  // Lettering needs the DOM. It does not change the mesh used to match feet.
  const meshes = stepMeshes({ ...face, markings: [] }, back);
  const plan = solderJoints(face, meshes);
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

  return face.parts.map(measure);
};

const input: unknown = await json(stdin);
const board = Schema.decodeUnknownSync(boardSchema)(input);

stdout.write(JSON.stringify([resolve(board, false), resolve(board, true)]));
