import { Effect, Layer } from 'effect';
import { BrowserHost } from 'effect/ui/html';

import { bench } from '../ui/bench.ts';

const root = document.querySelector('#root');

if (!(root instanceof HTMLElement)) {
  throw new TypeError('index.html must contain an element with the id "root".');
}

Layer.launch(BrowserHost.mount(bench, {}, root)).pipe(Effect.runFork);
