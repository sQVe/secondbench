import { Effect, Layer } from 'effect';
import { BrowserHost } from 'effect/ui/html';

import { bench } from '../ui/bench.ts';
import { Renderer } from '../ui/render/render.ts';

const root = document.querySelector('#root');

if (!(root instanceof HTMLElement)) {
  throw new TypeError('index.html must contain an element with the id "root".');
}

const application = BrowserHost.mount(bench, {}, root).pipe(Layer.provide(Renderer.layer));

Layer.launch(application).pipe(Effect.runFork);
