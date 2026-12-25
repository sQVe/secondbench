import { Effect, Schema } from 'effect';
import { Command, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';

import type { OutlineEstimate } from '../core/board.ts';
import { boardSchema, layoutLimit, layoutMebibytes, outlineEstimate } from '../core/board.ts';

const unauthorized = 401;
const outlineOpen = 409;
const fileType = Schema.instanceOf(File);
const bytesType = Schema.instanceOf(Blob);

const messages = UiSchema.TaggedEnum({
  Session: { signedIn: Schema.Boolean, status: Schema.String },
  Login: {},
  Choose: { files: Schema.Array(fileType) },
  Cancel: {},
  Offer: { layout: bytesType, estimate: outlineEstimate },
  EstimateOutline: {},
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

const staleLink = 'This sign-in link was already used or has expired. Get a new one.';

const failed = (status: string) => messages.Session({ signedIn: true, status });

const decode = Schema.decodeUnknownSync(boardSchema);
const decodeEstimate = Schema.decodeUnknownSync(outlineEstimate);

const offerText = ({ width, height, basis }: OutlineEstimate) => {
  const size = `${width.toFixed(1)} × ${height.toFixed(1)} mm`;

  return basis === 'parts'
    ? `This layout has no board edge. A rectangle around its parts measures ${size}. Use it for this preview? The real board can have another size and shape. Your file will stay unchanged.`
    : `KiCad cannot close the board outline. Its outer edge measures ${size}. Use it for this preview? Some cutouts may be missing. Your file will stay unchanged.`;
};

const copied = async (file: Blob) => {
  try {
    return new Blob([await file.arrayBuffer()]);
  } catch {
    return undefined;
  }
};

const receive = async (response: Response, bytes: Blob) => {
  try {
    if (response.status === outlineOpen) {
      return messages.Offer({ layout: bytes, estimate: decodeEstimate(await response.json()) });
    }

    return messages.Loaded({ board: decode(await response.json()) });
  } catch (error) {
    // A broken connection is not a bad answer.
    if (error instanceof SyntaxError || Schema.isSchemaError(error)) {
      return failed('The server sent an answer this page cannot read. Restart it and reload.');
    }

    throw error;
  }
};

const upload = Command.make(
  'PreviewLayout',
  { args: { layout: bytesType, estimateOutline: Schema.Boolean }, mode: 'switch' },
  ({ layout, estimateOutline }) =>
    Effect.tryPromise(async (signal) => {
      // The file can change on disk after an offer. Consent must reach the bytes that were checked.
      const bytes = estimateOutline ? layout : await copied(layout);

      if (!bytes) {
        return failed('The browser could not read this file. Choose it again.');
      }

      const address = estimateOutline ? '/api/preview/estimate-outline' : '/api/preview';

      const response = await fetch(address, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes,
        signal,
      });

      if (!response.ok && response.status !== outlineOpen) {
        return messages.Session({
          signedIn: response.status !== unauthorized,
          status: await response.text(),
        });
      }

      return receive(response, bytes);
    }).pipe(
      Effect.orElseSucceed(() => failed('Import interrupted. Check the server and try again.')),
    ),
);

export const preview = Html.component({
  name: 'PrivatePreview',
  props: Schema.Struct({ staleLink: Schema.optionalKey(Schema.Boolean) }),
  model: Schema.Struct({
    signedIn: Schema.Boolean,
    status: Schema.String,
    busy: Schema.Boolean,
    offered: Schema.NullOr(bytesType),
  }),
  message: messages,
  events: UiSchema.TaggedEnum({ Open: { board: boardSchema } }),
}).make({
  init: () => ({ signedIn: false, status: 'Checking sign-in…', busy: true, offered: null }),
  update: {
    Session: (step, { signedIn, status }) => {
      const stale = !signedIn && status === '' && step.props.staleLink === true;
      const text = stale ? staleLink : status;

      return step.set({ signedIn, status: text, busy: false, offered: null });
    },
    Login: (step) => step.evolve({ busy: true }).run(login.make()),
    Cancel: (step) =>
      step
        .evolve({ status: 'Import cancelled.', busy: false, offered: null })
        .run(Command.interrupt(upload)),
    Offer: (step, { layout, estimate }) =>
      step.evolve({ status: offerText(estimate), busy: false, offered: layout }),
    EstimateOutline: (step) => {
      const layout = step.model.offered;

      if (!layout) {
        return step.model;
      }

      return step
        .evolve({
          status: 'Importing layout with the estimated outline…',
          busy: true,
          offered: null,
        })
        .run(upload.make({ layout, estimateOutline: true }));
    },
    Loaded: (step, { board }) => step.emit({ _tag: 'Open', board }),
    Choose: (step, { files }) => {
      const file = files[0];

      if (!file || files.length !== 1 || !file.name.toLowerCase().endsWith('.kicad_pcb')) {
        return step.evolve({ status: 'Choose one .kicad_pcb layout.', offered: null });
      }

      if (file.size === 0 || file.size > layoutLimit) {
        return step.evolve({
          status: `Choose a non-empty layout up to ${layoutMebibytes} MiB.`,
          offered: null,
        });
      }

      return step
        .evolve({ busy: true, status: 'Importing layout…', offered: null })
        .run(upload.make({ layout: file, estimateOutline: false }));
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

    const accept = h.button
      .on('click', messages.EstimateOutline())
      .children('Preview with estimated outline');

    const decline = h.button.on('click', messages.Cancel()).children('Cancel');
    const choice = h.div.class('choice').children(accept, decline);
    const consent = model.offered ? choice : null;
    const back = h.a.attr('href', '/').children('Back to published boards');
    const check = session().pipe(Mount.map((message) => message));

    return h.section
      .class('preview')
      .onMount(check)
      .children(
        h.h1('Private board preview'),
        h.p(
          `Open one .kicad_pcb layout up to ${layoutMebibytes} MiB. Embedded files and images are left out. Components are estimated from footprints. No STEP files or electrical simulation.`,
        ),
        h.p('The importer runs locally. Only this tab keeps the preview, for up to 30 minutes.'),
        action,
        status,
        consent,
        stop,
        back,
      );
  },
});
