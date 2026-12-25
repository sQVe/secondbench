import { Cause, Deferred, Effect, Layer, Schema } from 'effect';
import { BrowserHost } from 'effect/ui/html';

import { boardSchema } from '../core/board.ts';
import type { Board } from '../core/board.ts';
import { correct } from '../core/correction.ts';
import type { PartAnswer, PartEstimates } from '../core/correction.ts';
import { bench } from '../ui/bench.ts';
import { Renderer, openPainters } from '../ui/render/render.ts';

interface Imported {
  readonly board: Board;
  readonly found: PartEstimates | null;
}

interface Looked {
  readonly answers: readonly PartAnswer[];
  readonly advanced: boolean;
}

interface Checked extends Imported {
  readonly looked: readonly PartAnswer[] | null;
}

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

const privateView = import.meta.env.DEV && new URLSearchParams(location.search).has('preview');

const staleLink = new URLSearchParams(location.search).get('preview') === 'stale-link';

const chooseFile = Effect.gen(function* () {
  const { preview } = yield* Effect.promise(() => import('../ui/preview.ts'));
  const selectedBoard = yield* Deferred.make<Imported>();

  yield* BrowserHost.mountEffect(preview, { staleLink }, root, {
    onEmit: ({ board, found }) =>
      Deferred.doneUnsafe(selectedBoard, Effect.succeed({ board, found })),
  });

  return yield* Deferred.await(selectedBoard);
}).pipe(Effect.scoped);

const correctParts = ({ board, found, looked }: Checked) =>
  Effect.gen(function* () {
    const { partCheck } = yield* Effect.promise(() => import('../ui/partCheck.ts'));
    const checked = yield* Deferred.make<Board>();

    yield* BrowserHost.mountEffect(partCheck, { board, found, looked }, root, {
      onEmit: (event) => Deferred.doneUnsafe(checked, Effect.succeed(event.board)),
    });

    return yield* Deferred.await(checked);
  }).pipe(Effect.scoped);

const checkParts = ({ board, found }: Imported) =>
  Effect.gen(function* () {
    const { looks, partLook } = yield* Effect.promise(() => import('../ui/partLook.ts'));

    if (!found || looks(board, found).length === 0) {
      return yield* correctParts({ board, found, looked: null });
    }

    const looked = yield* Deferred.make<Looked>();

    const { advanced, answers } = yield* Effect.gen(function* () {
      yield* BrowserHost.mountEffect(partLook, { board, found }, root, {
        onEmit: (event) => Deferred.doneUnsafe(looked, Effect.succeed(event)),
      });

      return yield* Deferred.await(looked);
    }).pipe(Effect.scoped);

    return advanced
      ? yield* correctParts({ board, found, looked: answers })
      : correct(board, answers);
  });

const choices = catalog
  .filter((entry) => privateView || entry !== selected)
  .map((entry) => ({ title: entry.title, href: '?board=' + encodeURIComponent(entry.id) }));

if (import.meta.env.DEV && !privateView) {
  choices.unshift({ title: 'Open private KiCad layout', href: '?preview' });
}

const start = Effect.gen(function* () {
  const painters = yield* openPainters;

  const board = privateView
    ? yield* chooseFile.pipe(Effect.flatMap(checkParts))
    : yield* Effect.promise(selected.load).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(boardSchema)),
        Effect.orDie,
      );

  const application = BrowserHost.mount(bench, { board, choices, privateView }, root).pipe(
    Layer.provide(Renderer.layer(board, painters)),
  );

  const show = Layer.launch(application);

  return yield* privateView
    ? show.pipe(
        Effect.timeoutOption('30 minutes'),
        Effect.tap(() =>
          Effect.sync(() => {
            location.replace('/?preview');
          }),
        ),
      )
    : show;
}).pipe(
  Effect.scoped,
  Effect.tapCause((cause) =>
    Cause.hasInterruptsOnly(cause)
      ? Effect.void
      : Effect.logError('The bench stopped', cause).pipe(
          Effect.andThen(
            Effect.sync(() => {
              const notice = document.createElement('p');

              notice.setAttribute('role', 'alert');
              notice.textContent = 'The bench stopped because of an error. Reload the page.';
              root.replaceChildren(notice);
            }),
          ),
        ),
  ),
);

const fiber = Effect.runFork(start);

if (privateView) {
  window.addEventListener('pagehide', () => {
    fiber.interruptUnsafe();
    root.replaceChildren();
  });

  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      location.reload();
    }
  });
}
