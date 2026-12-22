import { Effect, Schema } from 'effect';
import { Command, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';

import { boardSchema, layoutLimit } from '../core/board.ts';

const unauthorized = 401;
const fileType = Schema.instanceOf(File);

const messages = UiSchema.TaggedEnum({
  Session: { signedIn: Schema.Boolean, status: Schema.String },
  Login: {},
  Choose: { files: Schema.Array(fileType) },
  Cancel: {},
  Loaded: { board: boardSchema },
});

const unavailable = () =>
  messages.Session({
    signedIn: false,
    status: 'Local preview unavailable. Check the development server.',
  });

export const session = Mount.make('CheckPreviewSession', {}, (_node: HTMLElement) =>
  Effect.tryPromise((signal) => fetch('/api/preview/session', { method: 'POST', signal })).pipe(
    Effect.match({
      onFailure: unavailable,
      onSuccess: (response) =>
        response.ok || response.status === unauthorized
          ? messages.Session({ signedIn: response.ok, status: '' })
          : unavailable(),
    }),
  ),
);

const login = Command.make('LocalLogin', {}, () =>
  Effect.tryPromise(async (signal) => {
    const response = await fetch('/api/preview/login', { method: 'POST', signal });

    if (!response.ok) {
      return unavailable();
    }

    const path = await response.text();

    return messages.Session({
      signedIn: false,
      status: 'Open the one-time link in ' + path + ' within five minutes.',
    });
  }).pipe(Effect.orElseSucceed(unavailable)),
);

const failed = (status: string) => messages.Session({ signedIn: true, status });

const decode = Schema.decodeUnknownSync(boardSchema);

const upload = Command.make(
  'PreviewLayout',
  { args: { file: fileType }, mode: 'switch' },
  ({ file }) =>
    Effect.tryPromise(async (signal) => {
      const response = await fetch('/api/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
        signal,
      });

      if (!response.ok) {
        return messages.Session({
          signedIn: response.status !== unauthorized,
          status: await response.text(),
        });
      }

      const board = decode(await response.json());

      return messages.Loaded({ board });
    }).pipe(
      Effect.orElseSucceed(() => failed('Import interrupted. Check the server and try again.')),
    ),
);

export const preview = Html.component({
  name: 'PrivatePreview',
  props: Schema.Struct({}),
  model: Schema.Struct({ signedIn: Schema.Boolean, status: Schema.String, busy: Schema.Boolean }),
  message: messages,
  events: UiSchema.TaggedEnum({ Open: { board: boardSchema } }),
}).make({
  init: () => ({ signedIn: false, status: 'Checking sign-in…', busy: true }),
  update: {
    Session: (step, { signedIn, status }) => step.set({ signedIn, status, busy: false }),
    Login: (step) => step.evolve({ busy: true }).run(login.make()),
    Cancel: (step) =>
      step.evolve({ status: 'Import cancelled.', busy: false }).run(Command.interrupt(upload)),
    Loaded: (step, { board }) => step.emit({ _tag: 'Open', board }),
    Choose: (step, { files }) => {
      const file = files[0];

      if (!file || files.length !== 1 || !file.name.toLowerCase().endsWith('.kicad_pcb')) {
        return step.evolve({ status: 'Choose one .kicad_pcb layout.' });
      }

      if (file.size === 0 || file.size > layoutLimit) {
        return step.evolve({ status: 'Choose a non-empty layout up to 16 MiB.' });
      }

      return step.evolve({ busy: true, status: 'Importing layout…' }).run(upload.make({ file }));
    },
  },
  view: (h, model) => {
    const picker = h.input
      .attr('type', 'file')
      .attr('accept', '.kicad_pcb')
      .attr('aria-label', 'KiCad layout')
      .value('')
      .disabled(model.busy)
      .on('change', ({ files }) => messages.Choose({ files }));

    const signIn = h.button
      .disabled(model.busy)
      .on('click', messages.Login())
      .children('Get local sign-in link');

    const cancel = h.button.on('click', messages.Cancel()).children('Cancel import');

    const action = model.signedIn ? picker : signIn;
    const status = h.p.attr('role', 'status').children(model.status);
    const stop = model.busy && model.signedIn ? cancel : null;
    const back = h.a.attr('href', '/').children('Back to published boards');
    const check = session().pipe(Mount.map((message) => message));

    return h.section
      .class('preview')
      .onMount(check)
      .children(
        h.h1('Private board preview'),
        h.p(
          'Open one .kicad_pcb layout up to 16 MiB. Embedded files and images are left out. Components are estimated from footprints. No STEP files or electrical simulation.',
        ),
        h.p('The importer runs locally. Only this tab keeps the preview, for up to 30 minutes.'),
        action,
        status,
        stop,
        back,
      );
  },
});
