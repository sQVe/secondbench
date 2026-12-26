import { stdin, stdout } from 'node:process';
import { buffer } from 'node:stream/consumers';

import { importLayout } from './importLayout.ts';

const source = await buffer(stdin);
const start = performance.now();
const preview = await importLayout(source);
const importMs = Math.round(performance.now() - start);
const repeat = await importLayout(source);

if (JSON.stringify(preview) !== JSON.stringify(repeat)) {
  throw new Error('Repeating the same preview changed its projection.');
}

stdout.write(JSON.stringify({ preview, importMs }));
