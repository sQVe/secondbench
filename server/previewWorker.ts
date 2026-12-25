import { execFile } from 'node:child_process';
import type { ExecFileException } from 'node:child_process';
import { resolve as absolutePath } from 'node:path';

import { Schema } from 'effect';

import type { Board, OutlineEstimate } from '../src/core/board.ts';
import { boardSchema, layoutMebibytes, outlineEstimate } from '../src/core/board.ts';
import type { Description } from './estimates/estimates.ts';

interface ImportedBoard {
  readonly board: Board;
  /** Never sent to the browser. */
  readonly descriptions: readonly Description[];
}

/** A refusal in words, an outline the user may choose to accept, or the board. */
type Preview = string | { readonly estimate: OutlineEstimate } | ImportedBoard;

/** What identifies the parts with one footprint, as text for a model that names parts. */
const description = Schema.Struct({ package: Schema.String, part: Schema.NonEmptyString });

const outputLimit = 33_554_432;
const deadline = 60_000;
const validate = Schema.decodeUnknownSync(boardSchema);

const validateDescriptions = Schema.decodeUnknownSync(
  Schema.Struct({ descriptions: Schema.optionalKey(Schema.Array(description)) }),
);

const validateEstimate = Schema.decodeUnknownSync(outlineEstimate);

const limits = [
  'MemoryMax=1G',
  'MemorySwapMax=0',
  'TasksMax=128',
  'CPUQuota=100%',
  'RuntimeMaxSec=65s',
];

const openOutline = 16;
const tooMuchOutput = 25;
const noKicad = 27;
const outOfMemory = 137;
const crashed = 139;
const outOfTime = 152;

const cut = 'embedded files, images, saved text shapes and unused drawings';

const unreadable = 'KiCad could not read this layout. Check the file format and board outline.';

/** The computer lacks KiCad, so this says nothing about the layout. */
export class MissingKicadError extends Error {
  override readonly name = 'MissingKicadError';

  constructor() {
    super('KiCad 10 is missing. Install it with its Python bindings where this server runs.');
  }
}

/** What each exit code of the importer means. `boards/tools/preview.py` sets the codes up to 27. */
const refusals: Partial<Record<number | string, string>> = {
  10: unreadable,
  11: 'Check the closed Edge.Cuts outline, dimensions and pad geometry.',
  12: 'The board outline has too many points or cutouts for a preview.',
  14: 'The drilled holes and slots have too much detail for a preview.',
  15: `This layout is too large for a preview, even without its ${cut}.`,
  17: `This file is larger than ${layoutMebibytes} MiB.`,
  18: 'This layout is nested too deeply for a preview.',
  19: 'This layout has too many entries for a preview.',
  20: 'This layout has too many footprints for a preview.',
  21: 'This layout has too many pads for a preview.',
  22: 'This layout has too many tracks for a preview.',
  23: 'This layout has too many vias for a preview.',
  24: 'The pad shapes have too much detail for a preview.',
  [tooMuchOutput]: 'The finished preview is too large to send to the browser.',
  26: 'This layout was saved by a newer version of KiCad than this bench can read.',
  [outOfMemory]: 'This layout was stopped, probably because it needs too much memory.',
  [crashed]: unreadable,
  [outOfTime]: 'This layout needs more time than a preview allows.',
};

// Node stops the importer itself when it runs too long or writes too much, so there is no exit code.
const refusal = (error: ExecFileException) => {
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return tooMuchOutput;
  }

  if (error.killed === true) {
    return outOfTime;
  }

  // Node's deadline comes before that of systemd, so any other signal means that the memory ran out.
  return typeof error.signal === 'string' ? outOfMemory : (error.code ?? 0);
};

/** Import a private layout. Pass `estimateOutline` only when the user asked for it for these exact bytes. */
export const importPreview = (
  source: Buffer,
  signal: AbortSignal,
  estimateOutline = false,
): Promise<Preview> =>
  new Promise((resolve, reject) => {
    const args = [
      '--user',
      '--scope',
      '--quiet',
      ...limits.map((limit) => '--property=' + limit),
      '/bin/sh',
      absolutePath('boards/tools/import.sh'),
      '-',
      'preview',
      ...(estimateOutline ? ['estimate-outline'] : []),
    ];

    const options = { timeout: deadline, killSignal: 'SIGKILL', maxBuffer: outputLimit } as const;

    let stopped = false;

    const child = execFile('/usr/bin/systemd-run', args, options, (error, stdout) => {
      if (error?.code === openOutline) {
        try {
          resolve({ estimate: validateEstimate(JSON.parse(stdout)) });
        } catch {
          reject(new Error('The importer returned an incomplete outline.'));
        }

        return;
      }

      if (error?.code === noKicad) {
        reject(new MissingKicadError());

        return;
      }

      if (error) {
        const message = stopped ? undefined : refusals[refusal(error)];

        if (message !== undefined) {
          resolve(message);
        } else {
          reject(new Error('The isolated importer is unavailable.'));
        }

        return;
      }

      try {
        const output: unknown = JSON.parse(stdout);
        const { descriptions = [] } = validateDescriptions(output);

        resolve({ board: validate(output), descriptions });
      } catch {
        reject(new Error('The importer returned incomplete board geometry.'));
      }
    });

    const stop = () => {
      stopped = true;
      child.kill('SIGKILL');
    };

    if (signal.aborted) {
      stop();
    }

    signal.addEventListener('abort', stop, { once: true });

    child.once('close', () => {
      signal.removeEventListener('abort', stop);
    });

    // The importer can refuse a layout before it has read all of it. Its exit code says why.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(source);
  });

/** Import a layout without offering to estimate its outline. An open outline is a refusal here. */
export const importLayout = async (
  source: Buffer,
  signal: AbortSignal,
): Promise<string | Board> => {
  const result = await importPreview(source, signal);

  if (typeof result === 'string') {
    return result;
  }

  return 'estimate' in result ? 'KiCad cannot close the board outline.' : result.board;
};
