import { Effect, Layer, Schema } from 'effect';
import { BrowserHost } from 'effect/ui/html';

import { boardSchema } from '../core/board.ts';
import { bench } from '../ui/bench.ts';
import { Renderer } from '../ui/render/render.ts';

const root = document.querySelector('#root');

if (!(root instanceof HTMLElement)) {
  throw new TypeError('index.html must contain an element with the id "root".');
}

const manifests = import.meta.glob('../../boards/*/pack.json', { eager: true, import: 'default' });
const loaders = import.meta.glob('../../boards/*/board.json', { import: 'default' });

const manifest = Schema.Struct({
  title: Schema.String,
  default: Schema.optionalKey(Schema.Boolean),
});

const catalog = Object.entries(manifests).map(([path, data]) => {
  const entry = Schema.decodeUnknownSync(manifest)(data);
  const id = path.split('/').toReversed()[1];
  const load = loaders[path.replace('pack.json', 'board.json')];

  if (id === undefined || !load) {
    throw new Error('Incomplete board pack ' + path);
  }

  return { title: entry.title, default: entry.default, id, load };
});

const requested = new URLSearchParams(location.search).get('board');

const selected =
  catalog.find((entry) => entry.id === requested) ??
  catalog.find((entry) => entry.default === true) ??
  catalog[0];

if (!selected) {
  throw new Error('No board pack installed');
}

const board = Schema.decodeUnknownSync(boardSchema)(await selected.load());

const choices = catalog
  .filter((entry) => entry !== selected)
  .map((entry) => ({ title: entry.title, href: '?board=' + encodeURIComponent(entry.id) }));

const application = BrowserHost.mount(bench, { board, choices }, root).pipe(
  Layer.provide(Renderer.layer(board)),
);

Layer.launch(application).pipe(Effect.runFork);
