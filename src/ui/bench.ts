import { Effect, Schema, Stream } from 'effect';
import { Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';

import { boardSchema } from '../core/board.ts';
import type { Board } from '../core/board.ts';
import { Renderer, pick } from './render/render.ts';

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
  x: Schema.Finite,
  y: Schema.Finite,
  padId: Schema.NullOr(Schema.String),
  z: Schema.optionalKey(Schema.Finite),
});

const tool = Schema.Literals(['Probe', 'Inspect']);
const viewMode = Schema.Literals(['Top', 'Boardview', '3D']);
const control = Schema.Literals(['brightness', 'reflection', 'angle']);
const limits = { minimum: 20, brightness: 200, reflection: 100, angle: 360 };
const defaults = { brightness: 100, reflection: 80, angle: 0 };

const lighting = Schema.Struct({
  brightness: Schema.Finite,
  reflection: Schema.Finite,
  angle: Schema.Finite,
});

const display = {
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
  ToggleSync: {},
  Mode: { mode: viewMode },
  Adjust: { control, value: Schema.Finite },
  ResetLighting: {},
  Place: { ...point.fields, inspect: Schema.Boolean, lift: Schema.Boolean },
});

const measuredBoardArea = measureBoardArea().pipe(
  Mount.map((size) => benchMessage.MeasuredBoardArea({ size })),
);

const resolvePad = (board: Board, id: string | null) => {
  const part = board.parts.find((candidate) => candidate.pads.some((pad) => pad.id === id));
  const pad = part?.pads.find((candidate) => candidate.id === id);

  return { part, pad };
};

const describe = (board: Board, location: typeof point.Type | null) => {
  if (!location) {
    return 'Select a component or pad.';
  }

  const hit =
    location.padId === null ? pick(board, location, true) : resolvePad(board, location.padId);

  if (!hit?.part) {
    return 'Solder mask or opening';
  }

  const part = hit.part.reference + ' · ' + hit.part.value;

  if (location.padId === null || !hit.pad || hit.pad.number === '') {
    return part;
  }

  const net = hit.pad.net ? ' / ' + hit.pad.net : '';

  return part + ' · Pad ' + hit.pad.number + net;
};

const contact = (board: Board, location: typeof point.Type | null) => {
  if (!location) {
    return 'Lifted';
  }

  const { part, pad } = resolvePad(board, location.padId);

  const prefix = pad && pad.number !== '' ? 'Pad ' + pad.number + ' · ' : '';
  const name = part ? prefix + part.reference : 'No exposed pad';

  return name + ' · ' + location.x.toFixed(2) + ', ' + location.y.toFixed(2) + ' mm';
};

export const bench = Html.component({
  name: 'Bench',
  props: Schema.Struct({
    board: boardSchema,
    choices: Schema.Array(Schema.Struct({ title: Schema.String, href: Schema.String })),
  }),
  model: Schema.Struct({
    ...display,
    boardArea: Schema.NullOr(boardAreaSize),
    tool,
    selection: Schema.NullOr(point),
  }),
  message: benchMessage,
}).make({
  init: () => ({
    mode: 'Top',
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
    ToggleSync: (step) => step.evolve({ linked: !step.model.linked }),
    Fit: (step) => step.evolve({ fit: step.model.fit + 1 }),
    Place: (step, { x, y, inspect, lift, padId, z }) => {
      const location = { x, y, padId, z: z ?? 0 };

      if (inspect || step.model.tool === 'Inspect') {
        return step.evolve({ selection: location });
      }

      if (lift) {
        return step.evolve({ probe: null });
      }

      return step.evolve({ probe: location });
    },
  },
  view: (html, model) => {
    const { board, choices } = html.props;

    const sizeText =
      model.boardArea === null
        ? 'Measuring the board area.'
        : `Board area: ${model.boardArea.width} by ${model.boardArea.height} pixels.`;

    const selected = model.selection?.padId;

    const net =
      selected !== undefined && selected !== null
        ? (resolvePad(board, selected).pad?.net ?? '')
        : '';

    const mount = drawBoard({
      net,
      mode: model.mode,
      linked: model.linked,
      lighting: model.lighting,
      fit: model.fit,
      probe: model.probe,
    }).pipe(Mount.map((result) => benchMessage.Place(result)));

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
        html.h2('Microscope'),
        slider('brightness', 'Brightness'),
        slider('reflection', 'Reflection'),
        slider('angle', 'Light angle'),
        reset,
      );

    const syncHint = model.linked
      ? 'Stop sharing pan and zoom between Top and Boardview'
      : 'Share pan and zoom between Top and Boardview';

    const synced = model.linked ? 'true' : 'false';

    const lock = html.button
      .class('view-lock')
      .attr('aria-label', 'Sync Top and Boardview')
      .attr('aria-pressed', synced)
      .attr('title', syncHint)
      .on('click', benchMessage.ToggleSync())
      .children('Sync');

    const flatViews = html.div
      .class('flat-views')
      .children(lock, modeButton('Top'), modeButton('Boardview'));

    const views = html.div.class('board-views').children(flatViews, modeButton('3D'));

    const bar = html.header(
      html.h1('secondbench'),
      html.span(board.title + '  /  Front'),
      views,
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

    const panel = html.aside(
      html.h2('Inspector'),
      html.p(describe(board, model.selection)),
      html.h2('Red probe'),
      html.p(contact(board, model.probe)),
      controls,
      html.h2('Board pack'),
      html.p(`${board.width} × ${board.height} mm · ${board.parts.length} footprints`),
      html.p('KiCad geometry · Estimated finishes and bodies · No electrical simulation'),
      terms,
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

    return html.main(bar, area, panel, html.footer(html.span(hint), status));
  },
});
