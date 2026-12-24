import { stdin, stdout } from 'node:process';
import { buffer } from 'node:stream/consumers';

import { importLayout } from '../../server/previewWorker.ts';

const source = await buffer(stdin);
const signal = new AbortController().signal;
const start = performance.now();
const preview = await importLayout(source, signal);
const importMs = Math.round(performance.now() - start);
const repeat = await importLayout(source, signal);

if (JSON.stringify(preview) !== JSON.stringify(repeat)) {
  throw new Error('Repeating the same preview changed its projection.');
}

stdout.write(JSON.stringify({ preview, importMs }));
