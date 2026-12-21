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
});

const tool = Schema.Literals(['Probe', 'Inspect']);
const display = { probe: Schema.NullOr(point), fit: Schema.Finite };

export const drawBoard = Mount.makeStream(
  'DrawBoard',
  { args: display },
  (node: HTMLElement, args, changes) =>
    Stream.unwrap(Effect.map(Renderer, (render) => render(node, args, changes))),
);

const benchMessage = UiSchema.TaggedEnum({
  MeasuredBoardArea: { size: boardAreaSize },
  Choose: { tool },
  Fit: {},
  Place: { ...point.fields, inspect: Schema.Boolean, lift: Schema.Boolean },
});

const measuredBoardArea = measureBoardArea().pipe(
  Mount.map((size) => benchMessage.MeasuredBoardArea({ size })),
);

const describe = (board: Board, location: typeof point.Type | null) => {
  if (!location) {
    return 'Select a component or pad.';
  }

  const hit = pick(board, location);

  if (!hit?.part) {
    return 'Solder mask or opening';
  }

  const part = hit.part.reference + ' · ' + hit.part.value;

  if (!hit.pad || hit.pad.number === '') {
    return part;
  }

  const net = hit.pad.net ? ' / ' + hit.pad.net : '';

  return part + ' · Pad ' + hit.pad.number + net;
};

const contact = (board: Board, location: typeof point.Type | null) => {
  if (!location) {
    return 'Lifted';
  }

  const part = board.parts.find((candidate) =>
    candidate.pads.some((pad) => pad.id === location.padId),
  );

  const pad = part?.pads.find((candidate) => candidate.id === location.padId);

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
  init: () => ({ boardArea: null, probe: null, selection: null, fit: 0, tool: 'Probe' }),
  update: {
    MeasuredBoardArea: (step, { size }) => step.evolve({ boardArea: size }),
    Choose: (step, message) => step.evolve({ tool: message.tool }),
    Fit: (step) => step.evolve({ fit: step.model.fit + 1 }),
    Place: (step, { x, y, inspect, lift, padId }) => {
      const location = { x, y, padId };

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

    const mount = drawBoard({ fit: model.fit, probe: model.probe }).pipe(
      Mount.map((result) => benchMessage.Place(result)),
    );

    const button = (name: typeof tool.Type) => {
      const pressed = model.tool === name ? 'true' : 'false';

      return html.button
        .attr('aria-pressed', pressed)
        .on('click', benchMessage.Choose({ tool: name }))
        .children(name);
    };

    const status = html.span.attr('role', 'status').children(sizeText);
    const fit = html.button.on('click', benchMessage.Fit()).children('Fit board');
    const surface = html.div.class('surface').onMount(mount);

    const bar = html.header(
      html.h1('secondbench'),
      html.span(board.title + '  /  Front'),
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

    const panel = html.aside(
      html.h2('Inspector'),
      html.p(describe(board, model.selection)),
      html.h2('Red probe'),
      html.p(contact(board, model.probe)),
      html.h2('Board pack'),
      html.p(`${board.width} × ${board.height} mm · ${board.parts.length} footprints`),
      html.p('KiCad geometry · Estimated finishes and bodies · No electrical simulation'),
      terms,
      html.h2('Open board'),
      ...links,
    );

    return html.main(
      bar,
      area,
      panel,
      html.footer(
        html.span('Drag to pan · Wheel to zoom · Shift-click to inspect · Click tip to lift'),
        status,
      ),
    );
  },
});
