import { Schema } from 'effect';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';

import { boardFace, boardSchema, boardviewPads, footprintKey } from '../core/board.ts';
import type { Board, Pad, Part } from '../core/board.ts';
import {
  across,
  around,
  correct,
  correction,
  fittedCorrection,
  partKind,
  partKinds,
  middle,
  unpopulated,
  within,
} from '../core/correction.ts';
import type { Box, Correction, Fitted } from '../core/correction.ts';
import { packageBody } from './render/render.ts';

type Point = Readonly<{ x: number; y: number }>;

interface Drawn {
  readonly kind: string;
  readonly box: Box;
  readonly opposite: boolean;
}

interface Header {
  readonly columns: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
  readonly center: Point;
}

/** One footprint to ask about, drawn from its first part. */
interface Question {
  readonly package: string;
  readonly references: readonly string[];
  readonly weight: number;
  readonly lands: readonly (readonly Point[])[];
  readonly lines: readonly (readonly Point[])[];
  readonly view: Box;
  readonly body: Drawn | undefined;
  /** The middle of a body that the user describes. */
  readonly center: Point;
  readonly twoFaced: boolean;
  /** The pin header that its bare holes could take. */
  readonly header: Header | undefined;
}

const batch = 5;

// A drawn body is right more often than not, and a single land seldom carries one. Chosen, not measured.
const drawnShare = 0.3;
const singleShare = 0.15;

const vague = new Set(['neutral', 'flex']);

const { compare: inOrder } = new Intl.Collator('en', { numeric: true });

const drawnBody = (part: Part, home: Part): Drawn | undefined => {
  const body = part.mounted ? packageBody(part) : null;

  if (!body) {
    return undefined;
  }

  const { kind, width, height } = body;
  const { x, y } = across(part, home, { x: body.offsetX ?? 0, y: body.offset });

  const box = {
    left: x - width / 2,
    right: x + width / 2,
    top: y - height / 2,
    bottom: y + height / 2,
  };

  return { kind: part.fit?.type ?? kind, box, opposite: part !== home };
};

const decimals = 2;
const shortened = (value: number) => Number(value.toFixed(decimals));

const finest = 1;
const coarsest = 2.6;
const slack = 0.05;

/** Return the places along one axis if they lie at one pitch. */
const evenly = (values: readonly number[]) => {
  const places = values
    .toSorted((a, b) => a - b)
    .filter((value, index, all) => value - (all[index - 1] ?? -Infinity) > slack);

  const span = (places.at(-1) ?? 0) - (places[0] ?? 0);
  const pitch = places.length > 1 ? span / (places.length - 1) : undefined;

  const even = places.every(
    (value, index) => Math.abs(value - (places[0] ?? 0) - index * (pitch ?? 0)) <= slack,
  );

  return even ? { count: places.length, pitch, middle: (places[0] ?? 0) + span / 2 } : undefined;
};

/** Find a header that fits holes in one or two rows. The file cannot say whether it is there. */
const headerOf = (holes: readonly Point[]): Header | undefined => {
  const horizontal = evenly(holes.map(({ x }) => x));
  const vertical = evenly(holes.map(({ y }) => y));

  if (!horizontal || !vertical) {
    return undefined;
  }

  const columns = horizontal.count;
  const rows = vertical.count;
  const pitch = horizontal.pitch ?? vertical.pitch ?? 0;
  const square = Math.abs((vertical.pitch ?? pitch) - pitch) <= slack;
  const standard = pitch >= finest - slack && pitch <= coarsest + slack;
  const filled = columns * rows === holes.length && Math.min(columns, rows) <= 2;

  return square && standard && filled
    ? {
        columns,
        rows,
        width: shortened(columns * pitch),
        height: shortened(rows * pitch),
        center: { x: horizontal.middle, y: vertical.middle },
      }
    : undefined;
};

const bareRow = (home: Part, side: Part, lands: readonly Pad[]) => {
  const holes = lands.map((pad) => across(side, home, within(side, pad)));

  return lands.every((pad) => pad.drill > 0) ? headerOf(holes) : undefined;
};

const weigh = (view: Box, body: Drawn | undefined, numbers: number) => {
  const area = (view.right - view.left) * (view.bottom - view.top);
  const known = body !== undefined && !vague.has(body.kind);
  const single = !body && numbers <= 1;

  const counted = single ? area * singleShare : area;
  const doubt = known ? drawnShare : 1;

  return (Math.sqrt(counted) + 1) * doubt;
};

const inspect = (home: Part, other: Part | undefined): Question | undefined => {
  const [side, lands] = [home, other ?? home]
    .map((part) => [part, boardviewPads(part)] as const)
    .reduce((first, second) => (second[1].length > first[1].length ? second : first));

  const rings = lands.flatMap((pad) =>
    pad.outline.map((ring) => ring.map((place) => across(side, home, within(side, place)))),
  );

  const { layout } = home;
  const lines = [...(layout?.fabrication ?? []), ...(layout?.courtyard ?? [])];
  const view = around([...rings, ...lines].flat());

  if (!view) {
    return undefined;
  }

  const body = drawnBody(home, home) ?? (other && drawnBody(other, home));

  // A bare hole or a logo carries no part.
  if (!body && lands.length === 0) {
    return undefined;
  }

  const numbers = new Set(lands.map((pad) => pad.number)).size;

  return {
    package: home.package,
    references: [home.reference],
    weight: weigh(view, body, numbers),
    lands: rings,
    lines,
    view,
    body,
    center: middle(home, other),
    twoFaced: other !== undefined,
    header: body ? undefined : bareRow(home, side, lands),
  };
};

const homes = (board: Board) =>
  [false, true].flatMap((back) => {
    const far = boardFace(board, !back).parts.filter((part) => !part.layout);
    const others = new Map(far.map((part) => [footprintKey(part), part]));

    return boardFace(board, back)
      .parts.filter((part) => part.layout !== undefined && !unpopulated(part))
      .map((part) => inspect(part, others.get(footprintKey(part))));
  });

const ranked = new WeakMap<Board, readonly Question[]>();

/** List the footprints of a board, first those whose bodies matter most if they are wrong. */
export const questions = (board: Board): readonly Question[] => {
  const saved = ranked.get(board);

  if (saved) {
    return saved;
  }

  const groups = new Map<string, Question & { references: string[]; weight: number }>();

  for (const found of homes(board)) {
    const group = found && groups.get(found.package);

    if (group) {
      group.references.push(...found.references);
      group.weight += found.weight;
    } else if (found) {
      groups.set(found.package, { ...found, references: [...found.references] });
    }
  }

  for (const { references } of groups.values()) {
    references.sort(inOrder);
  }

  const result = [...groups.values()].toSorted((a, b) => b.weight - a.weight);

  ranked.set(board, result);

  return result;
};

const keep = 'keep';
const none = 'none';

const answer = Schema.Struct({
  choice: Schema.Union([Schema.Literals([keep, none]), partKind]),
  width: Schema.String,
  height: Schema.String,
  opposite: Schema.Boolean,
  onContacts: Schema.Boolean,
});

type Answer = typeof answer.Type;

const marginShare = 0.1;
const rounded = (value: number) => String(shortened(value));

const untouched = ({ body, lines }: Question): Answer => {
  const box = body?.box ?? around(lines.flat());

  return {
    choice: keep,
    width: box ? rounded(box.right - box.left) : '',
    height: box ? rounded(box.bottom - box.top) : '',
    opposite: body?.opposite ?? false,
    onContacts: false,
  };
};

const decode = Schema.decodeUnknownOption(correction);

/** Turn an answer into a correction. Return the footprint itself if its size is unusable. */
const settle = (footprint: string, { choice, width, height, opposite, onContacts }: Answer) => {
  if (choice === none) {
    return { package: footprint, fitted: false } as const;
  }

  const found = decode({
    package: footprint,
    fitted: true,
    kind: choice,
    width: Number(width.replace(',', '.')),
    height: Number(height.replace(',', '.')),
    opposite,
    ...(onContacts && choice === 'header' ? { onContacts: true } : {}),
  });

  return found._tag === 'Some' ? found.value : footprint;
};

const recalled = ({ kind, width, height, opposite, onContacts }: Fitted): Answer => ({
  choice: kind,
  width: String(width),
  height: String(height),
  opposite,
  onContacts: onContacts ?? false,
});

const messages = UiSchema.TaggedEnum({
  Answer: { package: Schema.String, answer },
  More: {},
  Open: {},
});

const names: Partial<Record<string, string>> = {
  led: 'LED',
  leadless: 'Leadless chip',
  through: 'Other part with wires',
  array: 'Resistor or capacitor array',
  neutral: 'unknown part',
  other: 'Something else',
};

const nameOf = (kind: string) => names[kind] ?? kind.charAt(0).toUpperCase() + kind.slice(1);

const listed = 4;

const partList = (references: readonly string[]) => {
  const rest = references.length - listed;

  return references.slice(0, listed).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
};

const path = (rings: readonly (readonly Point[])[], closed: boolean) =>
  rings
    .filter((ring) => ring.length > 0)
    .map((ring) => 'M' + ring.map(({ x, y }) => `${x},${y}`).join('L') + (closed ? 'Z' : ''))
    .join('');

const bodyBox = ({ body, center, header }: Question, given: Answer): Box | undefined => {
  if (given.choice === none) {
    return undefined;
  }

  if (given.choice === keep) {
    return body?.box;
  }

  const seated = given.onContacts && given.choice === 'header';
  const { x, y } = (seated ? header?.center : undefined) ?? center;
  const width = Number(given.width.replace(',', '.'));
  const height = Number(given.height.replace(',', '.'));

  if (!(width > 0 && height > 0)) {
    return undefined;
  }

  return {
    left: x - width / 2,
    right: x + width / 2,
    top: y - height / 2,
    bottom: y + height / 2,
  };
};

const corners = ({ left, top, right, bottom }: Box): readonly Point[] => [
  { x: left, y: top },
  { x: right, y: top },
  { x: right, y: bottom },
  { x: left, y: bottom },
];

const chosen = (value: string): Answer['choice'] =>
  value === none ? none : (partKinds.find((kind) => kind === value) ?? keep);

const estimate = ({ body }: Question) => {
  if (!body) {
    return 'No body found. Only its pads show.';
  }

  const width = rounded(body.box.right - body.box.left);
  const height = rounded(body.box.bottom - body.box.top);

  return `Estimated: ${nameOf(body.kind)}, ${width} × ${height} mm.`;
};

const properties = Schema.Struct({
  board: boardSchema,
  /** What the user said about footprints on earlier boards. */
  earlier: Schema.Array(fittedCorrection),
});

const opened = {
  board: boardSchema,
  /** The bodies to remember for other boards. A part that this board leaves out says nothing about those. */
  bodies: Schema.Array(fittedCorrection),
  /** The footprints whose estimate looks right, so that an earlier answer no longer holds. */
  forgotten: Schema.Array(Schema.String),
};

/** Ask about the parts that matter most before a private board opens. */
export const partCheck = Html.component({
  name: 'PartCheck',
  props: properties,
  model: Schema.Struct({
    shown: Schema.Int,
    answers: Schema.Record(Schema.String, answer),
    problem: Schema.NullOr(Schema.String),
  }),
  message: messages,
  events: UiSchema.TaggedEnum({ Open: opened }),
}).make({
  init: ({ props: { board, earlier } }) => {
    const footprints = questions(board).map((question) => question.package);
    const known = new Set(footprints);
    const found = earlier.filter((body) => known.has(body.package));
    const answers = Object.fromEntries(found.map((body) => [body.package, recalled(body)]));

    return { shown: batch, answers, problem: null };
  },
  update: {
    Answer: (step, message) =>
      step.evolve({
        answers: { ...step.model.answers, [message.package]: message.answer },
        problem: null,
      }),
    More: (step) => step.evolve({ shown: step.model.shown + batch }),
    Open: (step) => {
      const settled = Object.entries(step.model.answers)
        .filter(([, given]) => given.choice !== keep)
        .map(([footprint, given]) => settle(footprint, given));

      const bad = settled.find((found) => typeof found === 'string');

      if (bad !== undefined) {
        return step.evolve({ problem: `Give ${bad} a width and a height from 0.1 to 600 mm.` });
      }

      const changes = settled.filter((found): found is Correction => typeof found !== 'string');

      const bodies = changes.filter((change): change is Fitted => change.fitted);

      const forgotten = Object.entries(step.model.answers)
        .filter(([, given]) => given.choice === keep)
        .map(([footprint]) => footprint);

      const board = correct(step.props.board, changes);

      return step.emit({ _tag: 'Open', board, bodies, forgotten });
    },
  },
  view: (h, model) => {
    const footprints = h.props.earlier.map((body) => body.package);
    const before = new Set(footprints);
    const all = questions(h.props.board);
    const known = all.filter((question) => before.has(question.package));
    const asked = all.filter((question) => !before.has(question.package));

    const card = (question: Question) => {
      const footprint = question.package;
      const answered = Object.hasOwn(model.answers, footprint);
      const given = (answered ? model.answers[footprint] : undefined) ?? untouched(question);

      const say = (change: Partial<Answer>) =>
        messages.Answer({ package: footprint, answer: { ...given, ...change } });

      const box = bodyBox(question, given);
      const frame = around([question.view, box ?? question.view].flatMap(corners)) ?? question.view;
      const margin = Math.max(frame.right - frame.left, frame.bottom - frame.top) * marginShare;

      const viewBox = [
        frame.left - margin,
        frame.top - margin,
        frame.right - frame.left + 2 * margin,
        frame.bottom - frame.top + 2 * margin,
      ].join(' ');

      const outline = box ? [h.path.class('body').attr('d', path([corners(box)], true))] : [];

      const lands = h.path.class('lands').attr('d', path(question.lands, true));
      const lines = h.path.class('lines').attr('d', path(question.lines, false));

      const drawing = h.svg
        .attr('viewBox', viewBox)
        .attr('role', 'img')
        .attr('aria-label', 'Pads and body of ' + footprint)
        .children(lands, lines, ...outline);

      const option = (value: Answer['choice'], label: string) =>
        h.option
          .attr('value', value)
          .selected(given.choice === value)
          .children(label);

      const kept = question.body ? 'Looks right' : "I don't know";

      const choice = h.select
        .attr('aria-label', 'What is ' + footprint)
        .on('change', ({ value }) => say({ choice: chosen(value) }))
        .children(
          option(keep, kept),
          option(none, 'Not fitted'),
          ...partKinds.map((kind) => option(kind, nameOf(kind))),
        );

      const size = (side: 'width' | 'height', label: string) => {
        const field = h.input
          .attr('type', 'text')
          .attr('inputmode', 'decimal')
          .attr('aria-label', `${label} of ${footprint} in mm`)
          .value(given[side])
          .on('input', ({ value }) => say({ [side]: value }));

        return h.label.children(label + ' in mm', field);
      };

      const tick = h.input
        .attr('type', 'checkbox')
        .checked(given.opposite)
        .on('change', () => say({ opposite: !given.opposite }));

      const flipped = h.label.children(tick, 'On the other side of the board');
      const sides = question.twoFaced ? [flipped] : [];
      const sizes = [size('width', 'Width'), size('height', 'Height')];

      const described = given.choice !== keep && given.choice !== none;

      const details = described ? [h.div.class('choice').children(...sizes, ...sides)] : [];

      const text = h.div.children(
        h.h2(partList(question.references)),
        h.p(footprint.slice(footprint.lastIndexOf(':') + 1)),
        h.p(estimate(question)),
        choice,
        ...details,
      );

      return h.li.key(footprint).children(drawing, text);
    };

    const headerRow = ({ package: footprint, references, header }: Question) => {
      if (!header) {
        return [];
      }

      const { columns, rows, width, height } = header;
      const given = Object.hasOwn(model.answers, footprint) ? model.answers[footprint] : undefined;
      const ticked = given?.choice === 'header';

      const wanted: Answer = {
        choice: ticked ? keep : 'header',
        width: rounded(width),
        height: rounded(height),
        opposite: false,
        onContacts: !ticked,
      };

      const tick = h.input
        .attr('type', 'checkbox')
        .checked(ticked)
        .on('change', () => messages.Answer({ package: footprint, answer: wanted }));

      const name = footprint.slice(footprint.lastIndexOf(':') + 1);
      const text = `${partList(references)}: ${name}, ${columns} × ${rows} holes`;

      return [h.li.key(footprint).children(h.label.children(tick, text))];
    };

    const headers = asked.flatMap(headerRow);

    const pins = [
      h.h2('Pin headers'),
      h.p(
        'The file does not say whether these rows of holes have a pin header. Tick those that do.',
      ),
      h.ul.class('headers').children(...headers),
    ];

    const undrawn = headers.length > 0 ? pins : [];
    const cards = asked.slice(0, model.shown).map(card);
    const more = h.button.on('click', messages.More()).children('Show more parts');
    const open = h.button.class('primary').on('click', messages.Open()).children('Open board');
    const list = h.ul.children(...cards);
    const buttons = asked.length > model.shown ? [open, more] : [open];
    const actions = h.div.class('choice').children(...buttons);

    const remembered = [
      h.h2('Your answers from earlier boards'),
      h.p('These are filled in already. Check that they fit this board too.'),
      h.ul.children(...known.map(card)),
    ];

    const review = known.length > 0 ? remembered : [];
    const alert = h.p.attr('role', 'alert').children(model.problem ?? '');

    return h.section
      .class('preview part-check')
      .children(
        h.h1('Check these parts'),
        h.p(
          'The file does not say how big parts are, so their bodies are estimates. These footprints matter most. Correct those that are wrong. One answer covers every part with that footprint.',
        ),
        h.p(
          'Width and height are those of the body in the drawing, without its leads. Skip what you do not know.',
        ),
        ...undrawn,
        list,
        ...review,
        alert,
        actions,
      );
  },
});
