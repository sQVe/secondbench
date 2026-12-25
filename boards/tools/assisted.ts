import { stdin, stdout } from 'node:process';
import { json } from 'node:stream/consumers';

import { Schema } from 'effect';

import { importPreview } from '../../server/previewWorker.ts';
import { boardSchema } from '../../src/core/board.ts';
import type { Board } from '../../src/core/board.ts';
import { correct, correction } from '../../src/core/correction.ts';
import { questions } from '../../src/ui/partCheck.ts';

const request = Schema.Union([
  Schema.Struct({ layout: Schema.String }),
  Schema.Struct({ board: boardSchema, corrections: Schema.Array(correction) }),
]);

/** Import a layout as a user does who accepts an estimated outline. */
const open = async (source: Buffer) => {
  const { signal } = new AbortController();
  const first = await importPreview(source, signal);

  return typeof first !== 'string' && 'estimate' in first
    ? importPreview(source, signal, true)
    : first;
};

const order = (board: Board) => questions(board).map((question) => question.package);

/** List what a tick in the page says about each bare row of holes. */
const headers = (board: Board) =>
  questions(board).flatMap(({ package: footprint, header }) =>
    header
      ? [
          {
            package: footprint,
            fitted: true,
            kind: 'header',
            width: header.width,
            height: header.height,
            opposite: false,
            over: 'contacts',
          },
        ]
      : [],
  );

const input = Schema.decodeUnknownSync(request)(await json(stdin));

const answer = async () => {
  if ('board' in input) {
    return { board: correct(input.board, input.corrections) };
  }

  const opened = await open(Buffer.from(input.layout, 'base64'));

  if (typeof opened === 'string' || 'estimate' in opened) {
    return { refusal: opened };
  }

  const { board } = opened;

  return { board, order: order(board), headers: headers(board) };
};

stdout.write(JSON.stringify(await answer()));
