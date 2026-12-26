import { Effect, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Command, Mount, UiSchema } from 'effect/ui';
import { Html, HtmlCommand } from 'effect/ui/html';

import { action as actionSchema, caseEntry } from '../core/api.ts';
import type { Action, CaseEntry } from '../core/api.ts';
import { applyPending } from '../core/bench.ts';
import type { BenchState } from '../core/bench.ts';
import { boardSchema, boardFace, footprintKey } from '../core/board.ts';
import type { Board } from '../core/board.ts';
import { highlightName, inspected, inspectedNet, inspector, resolvePad } from './inspector.ts';
import { Renderer, coating } from './render/render.ts';
import {
  RepairState,
  SendAction,
  takesActions,
  leadActions,
  rack,
  rework,
  ticket,
} from './repair.ts';
import { review } from './review.ts';

interface Results {
  readonly repair: AsyncResult.AsyncResult<BenchState>;
}

const boardAreaSize = Schema.Struct({ width: Schema.Finite, height: Schema.Finite });

export const measureBoardArea = Mount.make(
  'MeasureBoardArea',
  {},
  (node: HTMLElement): Effect.Effect<typeof boardAreaSize.Type> =>
    Effect.sync(() => {
      const box = node.getBoundingClientRect();

      return { width: Math.round(box.width), height: Math.round(box.height) };
    }),
);

const point = Schema.Struct({
  meshRef: Schema.optionalKey(Schema.String),
  estimatedPadId: Schema.optionalKey(Schema.String),
  terminal: Schema.optionalKey(Schema.Boolean),
  back: Schema.Boolean,
  x: Schema.Finite,
  y: Schema.Finite,
  padId: Schema.NullOr(Schema.String),
  z: Schema.optionalKey(Schema.Finite),
});

const lead = Schema.Literals(['red', 'black']);

const leadContacts = Schema.Struct({ red: Schema.NullOr(point), black: Schema.NullOr(point) });

const tool = Schema.Literals(['Probe', 'Inspect']);
const viewMode = Schema.Literals(['Microscope', 'Boardview', '3D']);
const control = Schema.Literals(['brightness', 'reflection', 'angle']);
const limits = { minimum: 20, brightness: 200, reflection: 100, angle: 360 };
const lifted = { red: null, black: null };
const defaults = { brightness: 100, reflection: 80, angle: 0 };

const lighting = Schema.Struct({
  brightness: Schema.Finite,
  reflection: Schema.Finite,
  angle: Schema.Finite,
});

const display = {
  back: Schema.Boolean,
  linked: Schema.Boolean,
  mode: viewMode,
  lighting,
  leads: leadContacts,
  fit: Schema.Finite,
};

export const drawBoard = Mount.makeStream(
  'DrawBoard',
  { args: { ...display, net: Schema.String, removedParts: Schema.Array(Schema.String) } },
  (node: HTMLElement, args, changes) =>
    Stream.unwrap(Effect.map(Renderer, (render) => render(node, args, changes))),
);

const benchMessage = UiSchema.TaggedEnum({
  MeasuredBoardArea: { size: boardAreaSize },
  Choose: { tool },
  ChooseLead: { lead },
  Fit: {},
  Flip: {},
  ToggleSync: {},
  Mode: { mode: viewMode },
  Adjust: { control, value: Schema.Finite },
  ResetLighting: {},
  Act: { action: actionSchema },
  AskRework: { action: Schema.NullOr(actionSchema) },
  OpenedBench: { isNew: Schema.Boolean },
  ShowTicket: { isOpen: Schema.Boolean },
  ShowResult: { isOpen: Schema.Boolean },
  /** Light the connection under a lead, or that of a net on the selected part. */
  ShowConnections: { lead },
  Lift: { lead },
  Clear: {},
  Light: { net: Schema.String },
  Place: { ...point.fields, inspect: Schema.Boolean, lift: Schema.NullOr(lead) },
});

const measuredBoardArea = measureBoardArea().pipe(
  Mount.map((size) => benchMessage.MeasuredBoardArea({ size })),
);

const padsUnder = (leads: typeof leadContacts.Type) => ({
  red: leads.red?.padId ?? null,
  black: leads.black?.padId ?? null,
});

const stateOf = ({ repair }: Results) => (AsyncResult.isSuccess(repair) ? repair.value : undefined);

const contactOf = ({
  meshRef,
  estimatedPadId,
  terminal,
  back,
  x,
  y,
  padId,
  z,
}: typeof point.Type): typeof point.Type => {
  const estimated = estimatedPadId === undefined ? {} : { estimatedPadId };
  const base = { back, x, y, padId, z: z ?? 0, ...estimated };

  return meshRef === undefined ? base : { ...base, meshRef, terminal: terminal === true };
};

/** Bring the leads of the server to where the page shows them. */
const moveLeads = (state: BenchState | undefined, leads: typeof leadContacts.Type) => {
  if (state === undefined || !takesActions(state)) {
    return [];
  }

  return leadActions(applyPending(state).leads, padsUnder(leads)).map((action) =>
    SendAction.make({ action }),
  );
};

/** A technician takes the probes off the part before the iron touches it. */
const leadsAfter = (
  board: Board,
  leads: typeof leadContacts.Type,
  action: Action,
): typeof leadContacts.Type => {
  if (action._tag !== 'removePart' && action._tag !== 'fitPart') {
    return leads;
  }

  const kept = (place: typeof point.Type | null) => {
    const part = place === null ? undefined : inspected(board, place)?.part;

    return part?.reference === action.part ? null : place;
  };

  return { red: kept(leads.red), black: kept(leads.black) };
};

const canMove = (isRepair: boolean, state: BenchState | undefined) => {
  const ready = state !== undefined && takesActions(state);

  return !isRepair || ready;
};

const contact = (pack: Board, location: typeof point.Type | null) => {
  if (!location) {
    return 'Lifted';
  }

  const { part, pad } = resolvePad(boardFace(pack, location.back), location.padId);

  if (!part) {
    return 'Touch exposed metal';
  }

  const side = location.back ? 'Back' : 'Front';
  const number = pad.number ? ' pad ' + pad.number : '';

  return `${side} · ${part.reference}${number}`;
};

interface Asked {
  readonly selection: typeof point.Type | null;
  readonly askedRework: Action | null;
}

interface Sides {
  readonly mode: typeof viewMode.Type;
  readonly linked: boolean;
  readonly referenceBack: boolean;
  readonly back: boolean;
}

const isReference = ({ mode, linked }: Sides) => mode === 'Boardview' && !linked;

const shownBack = (model: Sides) => (isReference(model) ? model.referenceBack : model.back);

const viewDetails = (model: Sides) => {
  const back = shownBack(model);
  const orientation = back ? 'Back' : 'Front';
  const scope = isReference(model) ? 'Drawing' : 'Board';

  return { back, scope, orientation };
};

const inspectorHeading = Html.ref('Inspector', 'h2');

const revealInspector = HtmlCommand.ScrollIntoView.make({ ref: inspectorHeading }).pipe(
  Command.asNoop,
);

interface Highlight {
  readonly selection: typeof point.Type | null;
  readonly litNet: string;
}

const showing = (board: Board, model: Highlight, place: typeof point.Type | null) => {
  const { selection, litNet } = model;

  if (!selection || !place || !litNet) {
    return false;
  }

  if (inspectedNet(board, place) !== litNet) {
    return false;
  }

  if (inspectedNet(board, selection) === litNet) {
    return selection.padId === place.padId;
  }

  // A row chosen from the part body has no original pad.
  const part = inspected(board, selection)?.part;
  const target = inspected(board, place)?.part;

  return Boolean(part && target && footprintKey(part) === footprintKey(target));
};

const selectPlace = (board: Board, model: Highlight, selection: typeof point.Type | null) => ({
  selection,
  litNet: showing(board, model, selection) ? '' : inspectedNet(board, selection),
  askedRework: null,
});

const highlightBar = (html: Html.H<typeof benchMessage.Type>, board: Board, model: Highlight) => {
  const { selection, litNet } = model;

  if (!selection || !litNet) {
    return null;
  }

  const clear = html.button
    .attr('aria-label', 'Clear highlight')
    .attr('aria-keyshortcuts', 'Escape')
    .on('click', benchMessage.Clear())
    .children('Clear', html.kbd('Esc'));

  const name = highlightName(board, selection, litNet);
  const front = board.nets.some(({ net }) => net === litNet);
  const back = board.back.nets.some(({ net }) => net === litNet);
  const side = front ? 'Front only' : 'Back only';
  const faces = front && back ? 'Both sides' : side;

  return html.div.class('highlight').children(html.strong(name), html.span(faces), clear);
};

const footerHint = (mode: typeof viewMode.Type) => {
  let hint = 'Drag to pan · Wheel to zoom · Shift-click to inspect · Click tip to lift';

  if (mode === '3D') {
    hint = 'Drag to orbit · Middle-drag to pan · Wheel to zoom · Shift-click to inspect';
  }

  if (mode === 'Boardview') {
    hint = 'Click to inspect · Drag to pan · Wheel to zoom · Reference only';
  }

  return hint + ' · F to flip';
};

const isRepaired = (state: BenchState | undefined) => state?.confirmed.finish?._tag === 'repaired';

const repairLinks = (html: Html.H<typeof benchMessage.Type>, repairs: readonly CaseEntry[]) => {
  if (repairs.length === 0) {
    return [];
  }

  const links = repairs.map(({ caseId, title, complaint }) =>
    html.a
      .attr('href', '?case=' + encodeURIComponent(caseId))
      .children(html.strong(title), html.span(complaint)),
  );

  return [
    html.nav
      .class('repairs')
      .attr('aria-label', 'Repairs')
      .children(html.h2('Repairs'), ...links),
  ];
};

const caseButtons = (html: Html.H<typeof benchMessage.Type>, state: BenchState | undefined) => {
  if (state === undefined) {
    return [];
  }

  const result = isRepaired(state)
    ? html.button.on('click', benchMessage.ShowResult({ isOpen: true })).children('Result')
    : html.button
        .class('finish')
        .disabled(state.isClosed)
        .on('click', benchMessage.Act({ action: { _tag: 'finish' } }))
        .children('Finish');

  return [
    html.button.on('click', benchMessage.ShowTicket({ isOpen: true })).children('Job ticket'),
    result,
  ];
};

const padName = (pack: Board, id: string) => {
  for (const back of [false, true]) {
    const { part, pad } = resolvePad(boardFace(pack, back), id);

    if (part) {
      return pad.number === '' ? part.reference : `${part.reference} pad ${pad.number}`;
    }
  }

  return 'the board';
};

const dialogs = (
  html: Html.H<typeof benchMessage.Type>,
  board: Board,
  state: BenchState | undefined,
  { isTicketOpen, isResultOpen }: { isTicketOpen: boolean; isResultOpen: boolean },
) => {
  if (state === undefined) {
    return [];
  }

  const closeTicket = benchMessage.ShowTicket({ isOpen: false });

  const result = review(html, state, {
    isOpen: isResultOpen,
    close: benchMessage.ShowResult({ isOpen: false }),
    padName: (id) => padName(board, id),
  });

  return [ticket(html, applyPending(state), isTicketOpen, closeTicket), result];
};

const emptyPlaces = (state: BenchState | undefined) =>
  state === undefined ? [] : applyPending(state).removedParts;

const reworkControls = (
  html: Html.H<typeof benchMessage.Type>,
  board: Board,
  state: BenchState | undefined,
  { selection, askedRework }: Asked,
) => {
  const part = selection === null ? undefined : inspected(board, selection)?.part;

  if (state === undefined || !part) {
    return null;
  }

  return rework(html, state, part, {
    asked: askedRework,
    ask: (action) => benchMessage.AskRework({ action }),
    act: (action) => benchMessage.Act({ action }),
  });
};

export const bench = Html.component({
  name: 'Bench',
  props: Schema.Struct({
    board: boardSchema,
    estimatedVolts: Schema.optionalKey(Schema.Record(Schema.String, Schema.Finite)),
    choices: Schema.Array(Schema.Struct({ title: Schema.String, href: Schema.String })),
    /** The repairs to choose from, on a page without one. */
    repairs: Schema.optionalKey(Schema.Array(caseEntry)),
    /** Whether the server has a bench for this page. */
    isRepair: Schema.Boolean,
  }),
  model: Schema.Struct({
    ...display,
    referenceBack: Schema.Boolean,
    boardArea: Schema.NullOr(boardAreaSize),
    tool,
    activeLead: lead,
    selection: Schema.NullOr(point),
    /** The net whose connection is lit, or an empty text. */
    litNet: Schema.String,
    /** The rework that waits for a confirmation. */
    askedRework: Schema.NullOr(actionSchema),
    isOpened: Schema.Boolean,
    isTicketOpen: Schema.Boolean,
    isResultOpen: Schema.Boolean,
  }),
  message: benchMessage,
  queries: {
    repair: {
      query: RepairState,
      args: ({ props }) => (props.isRepair ? {} : undefined),
      onChange: (result) =>
        AsyncResult.isSuccess(result)
          ? benchMessage.OpenedBench({ isNew: result.value.confirmed.sequence === 0 })
          : undefined,
    },
  },
}).make({
  init: () => ({
    mode: 'Microscope',
    back: false,
    referenceBack: false,
    linked: true,
    lighting: defaults,
    boardArea: null,
    leads: lifted,
    activeLead: 'red',
    selection: null,
    litNet: '',
    fit: 0,
    tool: 'Probe',
    askedRework: null,
    isOpened: false,
    isTicketOpen: false,
    isResultOpen: false,
  }),
  update: {
    MeasuredBoardArea: (step, { size }) => step.evolve({ boardArea: size }),
    Choose: (step, message) => step.evolve({ tool: message.tool }),
    ChooseLead: (step, message) => step.evolve({ activeLead: message.lead }),
    Mode: (step, { mode }) => step.evolve({ mode }),
    Adjust: (step, { control: setting, value }) =>
      step.evolve({ lighting: { ...step.model.lighting, [setting]: value } }),
    ResetLighting: (step) => step.evolve({ lighting: defaults }),
    ToggleSync: (step) =>
      step.evolve({ linked: !step.model.linked, referenceBack: step.model.back }),
    Flip: (step) => {
      const { linked, back, referenceBack } = step.model;

      if (isReference(step.model)) {
        return step.evolve({ referenceBack: !referenceBack });
      }

      const drawing = linked ? !back : referenceBack;

      return step
        .evolve({
          back: !back,
          referenceBack: drawing,
          leads: lifted,
        })
        .run(...moveLeads(stateOf(step.queries), lifted));
    },
    // A lead whose move failed is still elsewhere on the server, so send the leads again first.
    Act: (step, { action }) => {
      const leads = leadsAfter(step.props.board, step.model.leads, action);

      return step
        .evolve({ leads, askedRework: null, isResultOpen: action._tag === 'finish' })
        .run(...moveLeads(stateOf(step.queries), leads), SendAction.make({ action }));
    },
    AskRework: (step, { action }) => step.evolve({ askedRework: action }),
    // A reload forgets where the leads were, so the bench starts with both in the air.
    OpenedBench: (step, { isNew }) =>
      step.model.isOpened
        ? step.evolve({})
        : step
            .evolve({
              isOpened: true,
              isTicketOpen: isNew,
              isResultOpen: isRepaired(stateOf(step.queries)),
            })
            .run(...moveLeads(stateOf(step.queries), step.model.leads)),
    Lift: (step, message) => {
      const state = stateOf(step.queries);

      if (!canMove(step.props.isRepair, state)) {
        return step.evolve({});
      }

      const leads = { ...step.model.leads, [message.lead]: null };

      return step.evolve({ leads }).run(...moveLeads(state, leads));
    },
    Clear: (step) => step.evolve({ litNet: '' }),
    ShowConnections: (step, message) => {
      const place = step.model.leads[message.lead];
      const next = selectPlace(step.props.board, step.model, place);

      return next.litNet ? step.evolve(next).run(revealInspector) : step.evolve({ litNet: '' });
    },
    Light: (step, { net }) => {
      const litNet = net === step.model.litNet ? '' : net;

      return step.evolve({ litNet });
    },
    ShowTicket: (step, { isOpen }) => step.evolve({ isTicketOpen: isOpen }),
    ShowResult: (step, { isOpen }) => step.evolve({ isResultOpen: isOpen }),
    Fit: (step) => step.evolve({ fit: step.model.fit + 1 }),
    Place: (step, { inspect, lift, ...place }) => {
      const { back } = place;
      const inspecting = inspect || step.model.tool === 'Inspect';

      // The canvas can report a click before it shows a requested flip or view. A lead also
      // needs the board itself on that face, because an unlinked drawing can show the other one.
      const reachable = inspecting || back === step.model.back;

      if (back !== shownBack(step.model) || !reachable) {
        return step.evolve({});
      }

      const location = contactOf(place);

      if (inspecting) {
        return step
          .evolve(selectPlace(step.props.board, step.model, location))
          .run(revealInspector);
      }

      const state = stateOf(step.queries);

      if (!canMove(step.props.isRepair, state)) {
        return step.evolve({});
      }

      const change = lift === null ? { [step.model.activeLead]: location } : { [lift]: null };
      const leads = { ...step.model.leads, ...change };

      return step.evolve({ leads }).run(...moveLeads(state, leads));
    },
  },
  view: (html, model) => {
    const { board, choices, isRepair } = html.props;
    const state = stateOf(html.queries);

    const sizeText =
      model.boardArea === null
        ? 'Measuring the board area.'
        : `Board area: ${model.boardArea.width} by ${model.boardArea.height} pixels.`;

    const { back, scope, orientation } = viewDetails(model);

    const mount = drawBoard({
      net: model.litNet,
      back,
      mode: model.mode,
      linked: model.linked,
      lighting: model.lighting,
      fit: model.fit,
      leads: model.leads,
      removedParts: emptyPlaces(state),
    }).pipe(
      Mount.map((result) => {
        if (result === 'flip') {
          return benchMessage.Flip();
        }

        return result === 'clear' ? benchMessage.Clear() : benchMessage.Place(result);
      }),
    );

    const button = (name: typeof tool.Type) => {
      const pressed = model.tool === name ? 'true' : 'false';

      return html.button
        .attr('aria-pressed', pressed)
        .disabled(model.mode === 'Boardview')
        .on('click', benchMessage.Choose({ tool: name }))
        .children(name);
    };

    const status = html.span.attr('role', 'status').children(sizeText);
    const fit = html.button.on('click', benchMessage.Fit()).children('Fit board');
    const surface = html.div.class('surface').onMount(mount);

    const modeButton = (mode: typeof viewMode.Type) => {
      const pressed = model.mode === mode ? 'true' : 'false';

      return html.button
        .attr('aria-pressed', pressed)
        .on('click', benchMessage.Mode({ mode }))
        .children(mode);
    };

    const slider = (setting: typeof control.Type, label: string) => {
      const value = model.lighting[setting];
      const unit = setting === 'angle' ? '°' : '%';
      const min = setting === 'brightness' ? limits.minimum : 0;

      const input = html.input
        .attr('type', 'range')
        .attr('aria-label', label)
        .attr('min', String(min))
        .attr('max', String(limits[setting]))
        .value(String(value))
        .on('input', (event) =>
          benchMessage.Adjust({ control: setting, value: Number(event.value) }),
        );

      return html.label.children(label, html.span(String(value) + unit), input);
    };

    const reset = html.button.on('click', benchMessage.ResetLighting()).children('Reset light');

    const light = html.section
      .class('light')
      .children(
        html.h2('Lighting'),
        slider('brightness', 'Brightness'),
        slider('reflection', 'Reflection'),
        slider('angle', 'Light angle'),
        reset,
      );

    const views = html.div
      .class('segments')
      .attr('role', 'group')
      .attr('aria-label', 'View')
      .children(modeButton('Microscope'), modeButton('Boardview'), modeButton('3D'));

    const checkbox = html.input
      .attr('type', 'checkbox')
      .checked(model.linked)
      .on('change', benchMessage.ToggleSync());

    const sync = html.label
      .class('sync')
      .attr('title', 'Microscope and Boardview share side, pan and zoom')
      .children(checkbox, 'Sync 2D views');

    const side = (name: string) => {
      const current = orientation === name;
      const pressed = current ? 'true' : 'false';

      return html.button
        .attr('aria-pressed', pressed)
        .disabled(current)
        .on('click', benchMessage.Flip())
        .children(name);
    };

    const announcement = html.span
      .class('face-announcement')
      .attr('aria-live', 'polite')
      .children(orientation);

    const choicesBySide = html.div
      .class('segments faces')
      .attr('role', 'group')
      .attr('aria-label', scope + ' side')
      .attr('aria-keyshortcuts', 'F')
      .children(side('Front'), side('Back'));

    const shortcut = html.kbd.attr('title', 'Flip ' + scope.toLowerCase() + ' (F)').children('F');

    const faces = html.div
      .class('board-faces')
      .children(html.span(scope), choicesBySide, shortcut, announcement);

    const bar = html.header(
      html.h1('secondbench'),
      html.span(state?.confirmed.title ?? board.title),
      views,
      sync,
      faces,
      button('Probe'),
      button('Inspect'),
      fit,
      ...caseButtons(html, state),
    );

    const area = html.div.class('board-area').onMount(measuredBoardArea).children(surface);

    const terms = html.details(
      html.summary('About this board'),
      html.p(board.title + ' · ' + board.licence),
      html.p(board.credit),
      html.pre(board.notice),
    );

    const links = choices.map((choice) => html.a.attr('href', choice.href).children(choice.title));

    const controls =
      model.mode === 'Boardview'
        ? html.p('Select a pad to highlight its connection. This view is for inspection only.')
        : light;

    const leadRow = (name: typeof lead.Type, label: string) => {
      const pressed = model.activeLead === name ? 'true' : 'false';
      const location = model.leads[name];

      const choice = html.button
        .attr('aria-pressed', pressed)
        .on('click', benchMessage.ChooseLead({ lead: name }))
        .children(html.span.class('dot ' + name), label);

      const action = showing(board, model, location) ? 'Hide' : 'Show';

      const trace = html.button
        .class('trace')
        .attr('aria-label', `${action} ${name} connections`)
        .attr('title', `${action} the connection at the ${name} lead`)
        .disabled(!inspectedNet(board, location))
        .on('click', benchMessage.ShowConnections({ lead: name }))
        .children(action);

      const lift = html.button
        .attr('aria-label', `Lift ${name} lead`)
        .disabled(!location || !canMove(isRepair, state))
        .on('click', benchMessage.Lift({ lead: name }))
        .children('Lift');

      return html.div.class('lead').children(choice, html.p(contact(board, location)), trace, lift);
    };

    const leadRows = html.div
      .attr('role', 'group')
      .attr('aria-label', 'Active lead')
      .children(leadRow('red', 'Red'), leadRow('black', 'Black'));

    const count = new Set([...board.parts, ...board.back.parts].map(footprintKey)).size;

    const instruments =
      state === undefined
        ? null
        : rack(html, state, padsUnder(model.leads), (action) => benchMessage.Act({ action }));

    const title = isRepair ? 'Selected part' : 'Inspector';

    const heading = html.h2.ref(inspectorHeading).children(title);

    const boardInfo = isRepair
      ? []
      : [
          controls,
          html.h2('Board pack'),
          html.p(`${board.width} × ${board.height} mm · ${count} footprints`),
          html.p(coating(boardFace(board, model.back)).description),
          html.p('KiCad geometry · Estimated component finishes · No electrical simulation'),
          html.h2('Open board'),
          ...links,
        ];

    const details = html.div.class('details').children(
      ...repairLinks(html, html.props.repairs ?? []),
      heading,
      ...inspector(html, board, {
        location: model.selection,
        volts: html.props.estimatedVolts?.[model.litNet],
        net: model.litNet,
        light: (net) => benchMessage.Light({ net }),
      }),
      reworkControls(html, board, state, model),
      ...boardInfo,
      terms,
    );

    const leadSection = html.section.class('leads').children(leadRows);

    const trace = highlightBar(html, board, model);
    const panel = html.aside(instruments, leadSection, trace, details);

    const help = footerHint(model.mode);
    const dimensions = isRepair ? null : status;

    return html.main(
      bar,
      area,
      panel,
      html.footer(html.span(help), dimensions),
      ...dialogs(html, board, state, model),
    );
  },
});
