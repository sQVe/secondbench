import { Cause, Effect, Layer, Schema, Stream, SubscriptionRef } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { KeyValueStore } from 'effect/persistence';
import { BrowserHost } from 'effect/ui/html';

import { Bench } from '../core/api.ts';
import type { CaseEntry } from '../core/api.ts';
import { parseBoard } from '../core/board.ts';
import { Desk, Link } from '../core/desk.ts';
import { bench } from '../ui/bench.ts';
import { Renderer, openPainters } from '../ui/render/render.ts';
import { RepairState, SendAction } from '../ui/repair.ts';
import { remoteBench } from './remoteBench.ts';
import { openRepair } from './repairSession.ts';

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

const query = new URLSearchParams(location.search);
const requestedCase = query.get('case');

const showNotice = (text: string) =>
  Effect.sync(() => {
    const notice = document.createElement('p');

    notice.setAttribute('role', 'alert');
    notice.textContent = text;
    root.replaceChildren(notice);
  });

const showOutdated = showNotice('This page is older than the server. Reload it.');

const entryOf = (id: string | null) =>
  catalog.find((entry) => entry.id === id) ??
  catalog.find((entry) => entry.default === true) ??
  catalog[0];

const showBoard = Effect.fnUntraced(function* (
  id: string | null,
  desk: Layer.Layer<Desk>,
  repairs: readonly CaseEntry[],
) {
  const selected = entryOf(id);

  if (!selected) {
    return yield* Effect.die(new Error('No board pack installed'));
  }

  const choices = catalog
    .filter((entry) => entry !== selected)
    .map((entry) => ({ title: entry.title, href: '?board=' + encodeURIComponent(entry.id) }));

  const painters = yield* openPainters;

  const board = yield* Effect.promise(selected.load).pipe(
    Effect.flatMap(parseBoard),
    Effect.catch((error) => Effect.as(Effect.logError('Invalid board pack', error), null)),
  );

  if (!board) {
    return yield* showNotice(
      'This board pack is invalid or incompatible. Update secondbench or import the KiCad layout again.',
    );
  }

  yield* Effect.sync(() => {
    root.replaceChildren();
  });

  const repair = Layer.merge(RepairState.layer, SendAction.layer).pipe(Layer.provide(desk));
  const services = Layer.merge(Renderer.layer(board, painters), repair);

  const props = { board, choices, repairs, isRepair: requestedCase !== null };
  const application = BrowserHost.mount(bench, props, root).pipe(Layer.provide(services));

  return yield* Layer.launch(application);
});

// The request goes on until the server answers, so say meanwhile whether it can be reached.
const showConnecting = Effect.gen(function* () {
  const { isConnected } = yield* Link;

  yield* Stream.runForEach(SubscriptionRef.changes(isConnected), (connected) => {
    const text = connected
      ? 'Connecting to the bench…'
      : 'No contact with the bench. Trying again…';

    return showNotice(text);
  });

  return yield* Effect.never;
});

const showRepair = Effect.fnUntraced(
  function* (caseId: string) {
    const opening = openRepair(caseId, query.has('again'));
    const opened = yield* Effect.raceFirst(opening, showConnecting);

    yield* Effect.sync(() => {
      // A reload must go on with this bench, not start another one.
      history.replaceState(null, '', `?case=${encodeURIComponent(caseId)}`);
    });

    const { board } = opened.bench;

    if (!catalog.some((entry) => entry.id === board)) {
      return yield* showNotice('This page does not have the board of this repair. Reload it.');
    }

    const link = Layer.succeedContext(yield* Effect.context<Bench | Link>());
    const desk = Desk.layer(opened).pipe(Layer.provide(link));

    return yield* showBoard(board, desk, []);
  },
  Effect.catchTags({
    ApiOutdated: () => showOutdated,
    BenchesFull: () => showNotice('Every bench is in use. Try again in a few minutes.'),
    CaseMissing: () => showNotice('This repair does not exist.'),
  }),
);

const connection = Layer.suspend(() => remoteBench(new URL('/rpc', location.href).href)).pipe(
  Layer.provide(FetchHttpClient.layer),
);

const connect = Effect.fnUntraced(function* (caseId: string) {
  const storage = KeyValueStore.layerStorage(() => sessionStorage);

  return yield* showRepair(caseId).pipe(Effect.provide(Layer.merge(connection, storage)));
});

const noRepairs = Effect.succeed<readonly CaseEntry[]>([]);

// Boards need no server, so do not wait long for one.
const listRepairs = Effect.flatMap(Bench, ({ listCases }) => listCases).pipe(
  Effect.provide(connection),
  Effect.timeoutOrElse({ duration: '1 second', orElse: () => noRepairs }),
  Effect.catchDefect((defect) =>
    Effect.andThen(Effect.logError('The list of repairs could not be read', defect), noRepairs),
  ),
);

const browse = Effect.gen(function* () {
  const repairs = yield* listRepairs;

  return yield* showBoard(query.get('board'), Desk.none, repairs);
}).pipe(Effect.catchTag('ApiOutdated', () => showOutdated));

const start = requestedCase === null ? browse : connect(requestedCase);

const page = start.pipe(
  Effect.scoped,
  Effect.tapCause((cause) =>
    Cause.hasInterruptsOnly(cause)
      ? Effect.void
      : Effect.logError('The bench stopped', cause).pipe(
          Effect.andThen(showNotice('The bench stopped because of an error. Reload the page.')),
        ),
  ),
);

Effect.runFork(page);
