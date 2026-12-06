import { Effect, Schema } from 'effect';
import { Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';

const boardAreaSize = Schema.Struct({ width: Schema.Number, height: Schema.Number });

export const measureBoardArea = Mount.make(
  'MeasureBoardArea',
  {},
  (node: HTMLElement): Effect.Effect<typeof boardAreaSize.Type> =>
    Effect.sync(() => {
      const box = node.getBoundingClientRect();

      return { width: Math.round(box.width), height: Math.round(box.height) };
    }),
);

const benchMessage = UiSchema.TaggedEnum({
  MeasuredBoardArea: { size: boardAreaSize },
});

const measuredBoardArea = measureBoardArea().pipe(
  Mount.map((size) => benchMessage.MeasuredBoardArea({ size })),
);

export const bench = Html.component({
  name: 'Bench',
  model: Schema.Struct({ boardArea: Schema.NullOr(boardAreaSize) }),
  message: benchMessage,
}).make({
  init: () => ({ boardArea: null }),
  update: {
    MeasuredBoardArea: (step, { size }) => step.evolve({ boardArea: size }),
  },
  view: (html, model) => {
    const sizeText =
      model.boardArea === null
        ? 'Measuring the board area.'
        : `Board area: ${model.boardArea.width} by ${model.boardArea.height} pixels.`;

    const title = html.h1('secondbench');
    const boardArea = html.div.class('board-area').onMount(measuredBoardArea);
    const status = html.p.attr('role', 'status').children(sizeText);

    return html.main(title, boardArea, status);
  },
});
