import { Effect, Schema, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import { Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';

import { action as actionSchema, caseEntry } from '../core/api.ts';
import type { Action, CaseEntry } from '../core/api.ts';
import { applyPending } from '../core/bench.ts';
import type { BenchState } from '../core/bench.ts';
import { boardSchema, boardFace, boardviewPads, footprintKey, surfacePads } from '../core/board.ts';
import type { Board, Pad, Part } from '../core/board.ts';
import { Renderer, pick, coating, evidence } from './render/render.ts';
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
const defaults = { diffused: true, brightness: 100, reflection: 80, angle: 0 };

const lighting = Schema.Struct({
  diffused: Schema.Boolean,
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
  Diffuser: { diffused: Schema.Boolean },
  ResetLighting: {},
  Act: { action: actionSchema },
  AskRework: { action: Schema.NullOr(actionSchema) },
  OpenedBench: { isNew: Schema.Boolean },
  ShowTicket: { isOpen: Schema.Boolean },
  ShowResult: { isOpen: Schema.Boolean },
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

const resolvePad = (board: Board, id: string | null, technical = false) => {
  if (id !== null) {
    for (const part of board.parts) {
      const pads = technical ? boardviewPads(part) : surfacePads(part);
      const pad = pads.find((candidate) => candidate.id === id);

      if (pad) {
        return { part, pad };
      }
    }
  }

  return { part: undefined, pad: undefined };
};

const padDescription = (part: Part, pad: Pad) => {
  const aperture =
    (pad.exposed?.length ?? 0) > 0 ? ' · Drawn mask opening' : ' · No assigned mask opening';

  const copper = part.copperOnly?.includes(pad) === true ? aperture : '';
  const number = pad.number ? ' · Pad ' + pad.number : '';
  const net = pad.net ? (number ? ' / ' : ' · ') + pad.net : '';

  return number + net + copper;
};

const inspected = (pack: Board, location: typeof point.Type) => {
  const board = boardFace(pack, location.back);

  return location.padId === null
    ? pick(board, location, true)
    : resolvePad(board, location.padId, true);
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

const describe = (pack: Board, location: typeof point.Type | null) => {
  if (!location) {
    return 'Select a component or pad.';
  }

  const hit = inspected(pack, location);

  if (!hit?.part) {
    return 'Solder mask or opening';
  }

  const side = location.back ? 'Back' : 'Front';

  const part =
    side +
    ' · ' +
    hit.part.reference +
    ' · ' +
    hit.part.value +
    evidence(pack, hit.part, location.back);

  if (location.padId === null || !hit.pad) {
    return part;
  }

  return part + padDescription(hit.part, hit.pad);
};

const contact = (pack: Board, location: typeof point.Type | null) => {
  if (!location) {
    return 'Lifted';
  }

  const board = boardFace(pack, location.back);
  const { part, pad } = resolvePad(board, location.padId);

  const prefix = pad && pad.number !== '' ? 'Pad ' + pad.number + ' · ' : '';
  const name = part ? prefix + part.reference : 'No exposed pad';

  const side = location.back ? 'Back' : 'Front';

  return side + ' · ' + name + ' · ' + location.x.toFixed(2) + ', ' + location.y.toFixed(2) + ' mm';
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

const viewDetails = (board: Board, model: Sides & { selection: typeof point.Type | null }) => {
  const back = shownBack(model);
  const orientation = back ? 'Back' : 'Front';
  const selectionBoard = boardFace(board, model.selection?.back ?? back);
  const net = resolvePad(selectionBoard, model.selection?.padId ?? null, true).pad?.net ?? '';
  const scope = isReference(model) ? 'Drawing' : 'Board';

  return { back, net, scope, orientation };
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
    Diffuser: (step, { diffused }) =>
      step.evolve({ lighting: { ...step.model.lighting, diffused } }),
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
        return step.evolve({ selection: location, askedRework: null });
      }

      const state = stateOf(step.queries);

      const isReady = state !== undefined && takesActions(state);

      if (step.props.isRepair && !isReady) {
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
    const shown = state === undefined ? undefined : applyPending(state);

    const sizeText =
      model.boardArea === null
        ? 'Measuring the board area.'
        : `Board area: ${model.boardArea.width} by ${model.boardArea.height} pixels.`;

    const { back, net, scope, orientation } = viewDetails(board, model);

    const mount = drawBoard({
      net,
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

        return benchMessage.Place(result);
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

    const diffuser = (diffused: boolean) => {
      const pressed = model.lighting.diffused === diffused ? 'true' : 'false';
      const label = diffused ? 'Diffused' : 'Direct';

      return html.button
        .attr('aria-pressed', pressed)
        .on('click', benchMessage.Diffuser({ diffused }))
        .children(label);
    };

    const source = html.div
      .class('segments')
      .attr('role', 'group')
      .attr('aria-label', 'Light source')
      .children(diffuser(true), diffuser(false));

    const reset = html.button.on('click', benchMessage.ResetLighting()).children('Reset light');

    const light = html.section
      .class('light')
      .children(
        html.h2('Lighting'),
        source,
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
      html.span(shown?.title ?? board.title),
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
      html.summary('Board licence · ' + board.licence),
      html.p(board.credit),
      html.pre(board.notice),
    );

    const links = choices.map((choice) => html.a.attr('href', choice.href).children(choice.title));

    const controls =
      model.mode === 'Boardview'
        ? html.p('Select a pad to highlight its net in green. This view is for inspection only.')
        : light;

    const leadRow = (name: typeof lead.Type, label: string) => {
      const pressed = model.activeLead === name ? 'true' : 'false';

      const choice = html.button
        .attr('aria-pressed', pressed)
        .on('click', benchMessage.ChooseLead({ lead: name }))
        .children(html.span.class('dot ' + name), label);

      return html.div.class('lead').children(choice, html.p(contact(board, model.leads[name])));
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

    const simulated = isRepair ? 'Simulated readings' : 'No electrical simulation';

    const details = html.div
      .class('details')
      .children(
        ...repairLinks(html, html.props.repairs ?? []),
        html.h2('Inspector'),
        html.p(describe(board, model.selection)),
        reworkControls(html, board, state, model),
        controls,
        html.h2('Board pack'),
        html.p(`${board.width} × ${board.height} mm · ${count} footprints`),
        html.p(coating(boardFace(board, model.back)).description),
        html.p('KiCad geometry · Estimated component finishes · ' + simulated),
        terms,
        html.h2('Open board'),
        ...links,
      );

    const leadSection = html.section.class('leads').children(html.h2('Leads'), leadRows);
    const panel = html.aside(instruments, leadSection, details);

    let hint = 'Drag to pan · Wheel to zoom · Shift-click to inspect · Click tip to lift';

    if (model.mode === '3D') {
      hint = 'Drag to orbit · Middle-drag to pan · Wheel to zoom · Shift-click to inspect';
    }

    if (model.mode === 'Boardview') {
      hint = 'Click to inspect · Drag to pan · Wheel to zoom · Reference only';
    }

    return html.main(
      bar,
      area,
      panel,
      html.footer(html.span(hint + ' · F to flip'), status),
      ...dialogs(html, board, state, model),
    );
  },
});
