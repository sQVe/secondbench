import { Effect, Schema } from 'effect';
import { Command, Component, Mount, UiSchema } from 'effect/ui';
import { Html, HtmlCommand } from 'effect/ui/html';

import type { OutlineEstimate } from '../core/board.ts';
import { boardSchema, layoutLimit, layoutMebibytes, outlineEstimate } from '../core/board.ts';
import { partEstimates } from '../core/correction.ts';

/** What the user agreed to for these exact bytes. */
interface Consent {
  readonly estimateOutline: boolean;
  readonly estimateParts: boolean;
}

const unauthorized = 401;
const outlineOpen = 409;
const fileType = Schema.instanceOf(File);
const bytesType = Schema.instanceOf(Blob);

/** What the server imported, and the choices that led to it. */
const imported = {
  board: boardSchema,
  layout: bytesType,
  estimateOutline: Schema.Boolean,
  /** What the AI said about these parts before. */
  saved: Schema.NullOr(partEstimates),
};

const messages = UiSchema.TaggedEnum({
  Session: { signedIn: Schema.Boolean, status: Schema.String },
  Login: {},
  Choose: { files: Schema.Array(fileType) },
  Cancel: {},
  Offer: { layout: bytesType, estimate: outlineEstimate },
  EstimateOutline: {},
  Loaded: imported,
  Estimated: { found: partEstimates },
  EstimateParts: {},
  SkipParts: {},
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
const decodeParts = Schema.decodeUnknownSync(partEstimates);
const savedAnswers = Schema.Struct({ saved: Schema.optionalKey(partEstimates) });
const decodeSaved = Schema.decodeUnknownSync(savedAnswers);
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

const receive = async (
  response: Response,
  bytes: Blob,
  { estimateOutline, estimateParts }: Consent,
) => {
  try {
    if (estimateParts) {
      return messages.Estimated({ found: decodeParts(await response.json()) });
    }

    if (response.status === outlineOpen) {
      return messages.Offer({ layout: bytes, estimate: decodeEstimate(await response.json()) });
    }

    const reply: unknown = await response.json();
    const { saved } = decodeSaved(reply);
    const known = saved && saved.estimates.length > 0 ? saved : null;

    return messages.Loaded({
      board: decode(reply),
      layout: bytes,
      estimateOutline,
      saved: known,
    });
  } catch (error) {
    // A broken connection is not a bad answer.
    if (error instanceof SyntaxError || Schema.isSchemaError(error)) {
      return failed('The server sent an answer this page cannot read. Restart it and reload.');
    }

    throw error;
  }
};

const addressOf = ({ estimateOutline, estimateParts }: Consent) => {
  const outline = estimateOutline ? '/estimate-outline' : '';
  const both = estimateOutline ? '/estimate-outline-and-parts' : '/estimate-parts';

  return '/api/preview' + (estimateParts ? both : outline);
};

const upload = Command.make(
  'PreviewLayout',
  {
    args: { layout: bytesType, estimateOutline: Schema.Boolean, estimateParts: Schema.Boolean },
    mode: 'switch',
  },
  ({ layout, estimateOutline, estimateParts }) =>
    Effect.tryPromise(async (signal) => {
      // The file can change on disk after an offer. Consent must reach the bytes that were checked.
      const bytes = estimateOutline || estimateParts ? layout : await copied(layout);

      if (!bytes) {
        return failed('The browser could not read this file. Choose it again.');
      }

      const address = addressOf({ estimateOutline, estimateParts });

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

      return receive(response, bytes, { estimateOutline, estimateParts });
    }).pipe(
      Effect.orElseSucceed(() => failed('Import interrupted. Check the server and try again.')),
    ),
);

const stoppedText = 'Stopped asking the AI.';
const unreadText = stoppedText + ' The answers so far could not be read.';
const heading = Html.ref('ConsentHeading', 'h1');

// A screen reader loses its place when the control that had focus goes away.
const focusHeading = HtmlCommand.focus(heading, () => Component.noop);

export const preview = Html.component({
  name: 'PrivatePreview',
  props: Schema.Struct({ staleLink: Schema.optionalKey(Schema.Boolean) }),
  model: Schema.Struct({
    signedIn: Schema.Boolean,
    status: Schema.String,
    busy: Schema.Boolean,
    offered: Schema.NullOr(bytesType),
    /** A board that can open now, or after the AI has looked at its parts. */
    ready: Schema.NullOr(Schema.Struct(imported)),
    /** The user stopped the AI, and the page reads the answers that came before. */
    stopped: Schema.Boolean,
  }),
  message: messages,
  events: UiSchema.TaggedEnum({
    Open: { board: boardSchema, found: Schema.NullOr(partEstimates) },
  }),
}).make({
  init: () => ({
    signedIn: false,
    status: 'Checking sign-in…',
    busy: true,
    offered: null,
    ready: null,
    stopped: false,
  }),
  update: {
    Session: (step, { signedIn, status }) => {
      const stale = !signedIn && status === '' && step.props.staleLink === true;
      const ready = signedIn ? step.model.ready : null;
      const told = step.model.stopped && ready ? unreadText : status;
      const text = stale ? staleLink : told;

      return step.set({
        signedIn,
        status: text,
        busy: false,
        offered: null,
        ready,
        stopped: false,
      });
    },
    Login: (step) => step.evolve({ busy: true }).run(login.make()),
    Cancel: (step) => {
      const { ready, stopped } = step.model;

      if (ready && !stopped) {
        const { layout, estimateOutline } = ready;
        const status = 'Stopped asking the AI. Reading the answers so far…';

        // The new upload interrupts the one that asks the AI.
        return step
          .evolve({ status, stopped: true })
          .run(focusHeading)
          .run(upload.make({ layout, estimateOutline, estimateParts: false }));
      }

      const status = ready ? stoppedText : 'Import cancelled.';

      const halted = step
        .evolve({
          status,
          busy: false,
          offered: null,
          stopped: false,
        })
        .run(Command.interrupt(upload));

      return ready ? halted.run(focusHeading) : halted;
    },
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
        .run(upload.make({ layout, estimateOutline: true, estimateParts: false }));
    },
    Loaded: (step, { board, layout, estimateOutline, saved }) => {
      if (board.estimable === undefined) {
        return step.emit({ _tag: 'Open', board, found: saved });
      }

      const status = step.model.stopped ? stoppedText : '';

      return step
        .evolve({
          status,
          busy: false,
          ready: { board, layout, estimateOutline, saved },
          stopped: false,
        })
        .run(focusHeading);
    },
    EstimateParts: (step) => {
      const { ready } = step.model;

      if (!ready) {
        return step.model;
      }

      const { board, layout, estimateOutline } = ready;
      const status = `Asking about ${board.estimable ?? 0} kinds of parts…`;

      return step
        .evolve({ status, busy: true })
        .run(upload.make({ layout, estimateOutline, estimateParts: true }));
    },
    Estimated: (step, { found }) =>
      step.model.ready
        ? step.emit({ _tag: 'Open', board: step.model.ready.board, found })
        : step.model,
    SkipParts: (step) =>
      step.model.ready
        ? step.emit({ _tag: 'Open', board: step.model.ready.board, found: step.model.ready.saved })
        : step.model,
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
        .run(upload.make({ layout: file, estimateOutline: false, estimateParts: false }));
    },
  },
  view: (h, model) => {
    // Both screens share this element, or the sign-in check would run again.
    const check = session().pipe(Mount.map((message) => message));
    const section = h.section.class('preview').onMount(check);

    if (model.ready) {
      const progress = h.p.attr('role', 'status').children(model.status);
      const title = h.h1.ref(heading).attr('tabindex', '-1');
      const question = title.children('Let AI recognise the parts?');

      const yes = h.button
        .class('primary')
        .disabled(model.busy)
        .on('click', messages.EstimateParts())
        .children('Yes, use AI');

      const { board, saved } = model.ready;
      const no = saved ? 'No, use only the saved answers' : 'No, open without AI';
      const refuse = h.button.on('click', messages.SkipParts()).children(no);
      const count = `We have saved answers about ${saved?.estimates.length ?? 0} kinds of parts, and none about ${board.estimable ?? 0}. We would send only those without an answer.`;
      const news = saved ? [h.p(count)] : [];
      const halt = h.button.on('click', messages.Cancel()).children('Stop');
      const other = model.busy ? halt : refuse;
      const actions = h.div.class('choice').children(yes, other);

      return section.children(
        question,
        h.p(
          'Your board is ready. AI can tell what many of its parts are and how big they are. It can be wrong, and you can correct it.',
        ),
        ...news,
        h.p(
          'If you say yes, we send each kind of part to the company Anthropic: its name, values and notes, its contacts, its drawing and the names of its 3D models. We never send your file, its connections or your account.',
        ),
        h.p(
          'Notes go as they are written in the file, so say no if they are secret. We save the answers without the text, so the same part is not sent again.',
        ),
        progress,
        actions,
      );
    }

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

    return section.children(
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
