import { execFile } from 'node:child_process';
import type { ExecFileException } from 'node:child_process';
import { resolve as absolutePath } from 'node:path';

import { Schema } from 'effect';

import type { Board, OutlineGap } from '../src/core/board.ts';
import { boardSchema, describeGap, outlineGap } from '../src/core/board.ts';

/** A refusal in words, a gap the user may choose to close, or the board. */
type Preview = string | { readonly gap: OutlineGap } | Board;

const outputLimit = 12_582_912;
const deadline = 25_000;
const validate = Schema.decodeUnknownSync(boardSchema);
const validateGap = Schema.decodeUnknownSync(outlineGap);

const limits = [
  'MemoryMax=1G',
  'MemorySwapMax=0',
  'TasksMax=128',
  'CPUQuota=100%',
  'RuntimeMaxSec=25s',
];

const invalid = 10;
const geometry = 11;
const oversized = 12;
const tooManyDrills = 14;
const tooDetailed = 15;
const smallGap = 16;
const killed = 137;

// Node stops the importer itself when it runs too long or writes too much, so there is no exit code.
const refusal = (error: ExecFileException) => {
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return oversized;
  }

  return error.killed === true || error.signal ? killed : (error.code ?? 0);
};

const failure = (code: number | string) => {
  switch (code) {
    case geometry:
      return 'Check the closed Edge.Cuts outline, dimensions and pad geometry.';
    case tooManyDrills:
      return 'This layout exceeds the preview limit for drill and slot geometry.';
    case oversized:
      return 'The layout exceeds the preview geometry or output limit.';
    case tooDetailed:
      return 'This layout has too much detail to preview, even without its embedded files and images.';
    case killed:
      return 'This layout needs more time or memory than a preview allows.';
    case invalid:
      return 'KiCad could not read this layout. Check the file format and board outline.';
    default:
      return undefined;
  }
};

/** Import a private layout. Pass `closeGap` only when the user asked for it for these exact bytes. */
export const importPreview = (
  source: Buffer,
  signal: AbortSignal,
  closeGap = false,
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
      ...(closeGap ? ['close-gap'] : []),
    ];

    const options = { timeout: deadline, killSignal: 'SIGKILL', maxBuffer: outputLimit } as const;

    let stopped = false;

    const child = execFile('/usr/bin/systemd-run', args, options, (error, stdout) => {
      if (error?.code === smallGap) {
        try {
          resolve({ gap: validateGap(JSON.parse(stdout)) });
        } catch {
          reject(new Error('The importer returned an incomplete gap.'));
        }

        return;
      }

      if (error) {
        const message = stopped ? undefined : failure(refusal(error));

        if (message) {
          resolve(message);
        } else {
          reject(new Error('The isolated importer is unavailable.'));
        }

        return;
      }

      try {
        const board = validate(JSON.parse(stdout));

        resolve(board);
      } catch {
        reject(new Error('The importer returned incomplete board geometry.'));
      }
    });

    const stop = () => {
      stopped = true;
      child.kill('SIGKILL');
    };

    signal.addEventListener('abort', stop, { once: true });

    child.once('close', () => {
      signal.removeEventListener('abort', stop);
    });

    child.stdin?.on('error', stop);
    child.stdin?.end(source);
  });

/** Import a layout without offering to close a gap. An open gap is a refusal here. */
export const importLayout = async (
  source: Buffer,
  signal: AbortSignal,
): Promise<string | Board> => {
  const result = await importPreview(source, signal);

  if (typeof result === 'string' || !('gap' in result)) {
    return result;
  }

  const { owner, length } = describeGap(result.gap);

  return owner + ' has a ' + length + ' gap.';
};
