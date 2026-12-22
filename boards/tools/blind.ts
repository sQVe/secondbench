import { createHash } from 'node:crypto';
import { stdin, stdout } from 'node:process';
import { buffer } from 'node:stream/consumers';

import { importLayout } from '../../server/previewWorker.ts';

const source = await buffer(stdin);

const attempt = async () => {
  const start = performance.now();

  const outcome = await importLayout(source, new AbortController().signal).then(
    (result) => (typeof result === 'string' ? { rejection: result } : { preview: result }),
    (error: unknown) => ({ error: error instanceof Error ? error.message : 'Unknown failure' }),
  );

  const ms = Math.round(performance.now() - start);
  const sha256 = createHash('sha256').update(JSON.stringify(outcome)).digest('hex');

  return { ...outcome, ms, sha256 };
};

// Report both attempts, so a retry can never hide a first failure.
const first = await attempt();
const second = await attempt();

const repeat = 'preview' in second ? { ...second, preview: null } : second;

stdout.write(JSON.stringify([first, repeat]));
