import { execFile } from 'node:child_process';
import { resolve as absolutePath } from 'node:path';

import { Schema } from 'effect';

import type { Board } from '../src/core/board.ts';
import { boardSchema } from '../src/core/board.ts';

const outputLimit = 12_582_912;
const deadline = 25_000;
const validate = Schema.decodeUnknownSync(boardSchema);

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
const killed = 137;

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

export const importLayout = (source: Buffer, signal: AbortSignal): Promise<string | Board> =>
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
    ];

    const options = { timeout: deadline, killSignal: 'SIGKILL', maxBuffer: outputLimit } as const;

    const child = execFile('/usr/bin/systemd-run', args, options, (error, stdout) => {
      if (error) {
        const message = failure(error.code ?? 0);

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

    const stop = () => child.kill('SIGKILL');

    signal.addEventListener('abort', stop, { once: true });

    child.once('close', () => {
      signal.removeEventListener('abort', stop);
    });

    child.stdin?.on('error', stop);
    child.stdin?.end(source);
  });
