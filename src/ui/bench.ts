import { Effect, Schema, Stream } from 'effect';
import { Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';

import {
  boardSchema,
  boardFace,
  boardviewPads,
  footprintKey,
  isUncertain,
  surfacePads,
} from '../core/board.ts';
import type { Board, Pad, Part } from '../core/board.ts';
import { Renderer, pick, coating, evidence, previewSummary } from './render/render.ts';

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

const tool = Schema.Literals(['Probe', 'Inspect']);
const viewMode = Schema.Literals(['Microscope', 'Boardview', '3D']);
const control = Schema.Literals(['brightness', 'reflection', 'angle']);
const limits = { minimum: 20, brightness: 200, reflection: 100, angle: 360 };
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
  probe: Schema.NullOr(point),
  fit: Schema.Finite,
};

export const drawBoard = Mount.makeStream(
  'DrawBoard',
  { args: { ...display, net: Schema.String } },
  (node: HTMLElement, args, changes) =>
    Stream.unwrap(Effect.map(Renderer, (render) => render(node, args, changes))),
);

const benchMessage = UiSchema.TaggedEnum({
  MeasuredBoardArea: { size: boardAreaSize },
  Choose: { tool },
  Fit: {},
  Flip: {},
  ToggleSync: {},
  Mode: { mode: viewMode },
  Adjust: { control, value: Schema.Finite },
  ResetLighting: {},
  Place: { ...point.fields, inspect: Schema.Boolean, lift: Schema.Boolean },
});

const measuredBoardArea = measureBoardArea().pipe(
  Mount.map((size) => benchMessage.MeasuredBoardArea({ size })),
);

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

const describe = (pack: Board, location: typeof point.Type | null) => {
  if (!location) {
    return 'Select a component or pad.';
  }

  const board = boardFace(pack, location.back);

  const hit =
    location.padId === null ? pick(board, location, true) : resolvePad(board, location.padId, true);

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

const previewNotes = ({ omitted = [], outlineEstimated }: Board) => {
  const files = omitted.includes('files') ? ['embedded files'] : [];
  const images = omitted.includes('images') ? ['images'] : [];
  const assets = [...files, ...images].join(' and ');
  const notes: string[] = [];

  if (outlineEstimated === 'edge') {
    notes.push('Estimated outline. Some cutouts may be missing. Your file is unchanged.');
  }

  if (outlineEstimated === 'parts') {
    notes.push(
      'Your file has no board edge. This rectangle around the parts is an estimate. The real board can have another size and shape.',
    );
  }

  if (assets) {
    notes.push('This preview leaves out the ' + assets + ' in your layout.');
  }

  if (omitted.includes('fonts')) {
    notes.push('Text in custom fonts may look different from KiCad.');
  }

  return notes.join(' ');
};

export const bench = Html.component({
  name: 'Bench',
  props: Schema.Struct({
    board: boardSchema,
    privateView: Schema.optionalKey(Schema.Boolean),
    choices: Schema.Array(Schema.Struct({ title: Schema.String, href: Schema.String })),
  }),
  model: Schema.Struct({
    ...display,
    referenceBack: Schema.Boolean,
    boardArea: Schema.NullOr(boardAreaSize),
    tool,
    selection: Schema.NullOr(point),
  }),
  message: benchMessage,
}).make({
  init: () => ({
    mode: 'Microscope',
    back: false,
    referenceBack: false,
    linked: true,
    lighting: defaults,
    boardArea: null,
    probe: null,
    selection: null,
    fit: 0,
    tool: 'Probe',
  }),
  update: {
    MeasuredBoardArea: (step, { size }) => step.evolve({ boardArea: size }),
    Choose: (step, message) => step.evolve({ tool: message.tool }),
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

      return step.evolve({
        back: !back,
        referenceBack: drawing,
        probe: null,
      });
    },
    Fit: (step) => step.evolve({ fit: step.model.fit + 1 }),
    Place: (step, { meshRef, estimatedPadId, terminal, back, x, y, inspect, lift, padId, z }) => {
      const inspecting = inspect || step.model.tool === 'Inspect';

      // The canvas can report a click before it shows a requested flip or view. The probe also
      // needs the board itself on that face, because an unlinked drawing can show the other one.
      const reachable = inspecting || back === step.model.back;

      if (back !== shownBack(step.model) || !reachable) {
        return step.evolve({});
      }

      const base = {
        back,
        x,
        y,
        padId,
        z: z ?? 0,
        ...(estimatedPadId === undefined ? {} : { estimatedPadId }),
      };

      const location =
        meshRef === undefined ? base : { ...base, meshRef, terminal: terminal === true };

      if (inspecting) {
        return step.evolve({ selection: location });
      }

      if (lift) {
        return step.evolve({ probe: null });
      }

      return step.evolve({ probe: location });
    },
  },
  view: (html, model) => {
    const { board, choices, privateView } = html.props;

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
      probe: model.probe,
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
      html.span(board.title),
      views,
      sync,
      faces,
      button('Probe'),
      button('Inspect'),
      fit,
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

    const count = new Set([...board.parts, ...board.back.parts].map(footprintKey)).size;

    const details =
      privateView === true ? html.a.attr('href', '/').children('Close private preview') : terms;

    const source = privateView === true ? 'Private layout' : 'Board pack';

    const summary = privateView === true ? [html.p(previewSummary(board))] : [];

    const uncertain = [...board.parts, ...board.back.parts].filter(isUncertain).length;

    const legend = html.p
      .class('uncertain')
      .children(
        `The AI was unsure about ${uncertain} of the bodies here. Boardview shows them with a dashed outline. The probe may name the wrong contact there.`,
      );

    const doubts = uncertain > 0 ? [legend] : [];
    const notes = previewNotes(board);
    const note = html.p.class('omissions').attr('role', 'note').children(notes);
    const warning = notes ? [note] : [];

    const panel = html.aside(
      ...warning,
      html.h2('Inspector'),
      html.p(describe(board, model.selection)),
      html.h2('Red probe'),
      html.p(contact(board, model.probe)),
      controls,
      html.h2(source),
      html.p(`${board.width} × ${board.height} mm · ${count} footprints`),
      ...summary,
      ...doubts,
      html.p(coating(boardFace(board, model.back)).description),
      html.p('KiCad geometry · Estimated component finishes · No electrical simulation'),
      details,
      html.h2('Open board'),
      ...links,
    );

    let hint = 'Drag to pan · Wheel to zoom · Shift-click to inspect · Click tip to lift';

    if (model.mode === '3D') {
      hint = 'Drag to orbit · Middle-drag to pan · Wheel to zoom · Shift-click to inspect';
    }

    if (model.mode === 'Boardview') {
      hint = 'Click to inspect · Drag to pan · Wheel to zoom · Reference only';
    }

    return html.main(bar, area, panel, html.footer(html.span(hint + ' · F to flip'), status));
  },
});
