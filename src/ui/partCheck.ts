import { Effect, Schema } from 'effect';
import { Component, Mount, UiSchema } from 'effect/ui';
import { Html, HtmlCommand } from 'effect/ui/html';

import { boardFace, boardSchema, boardviewPads, footprintKey, smallestLeg } from '../core/board.ts';
import type { Board, Pad, Part } from '../core/board.ts';
import {
  across,
  around,
  correct,
  correction,
  partEstimates,
  partKind,
  partKinds,
  headerOf,
  middle,
  outlineOf,
  outlineKind,
  outlineKinds,
  namesDecide,
  reached,
  shortened,
  unpopulated,
  within,
} from '../core/correction.ts';
import type { Box, Correction, Header, OutlineKind, PartEstimates } from '../core/correction.ts';
import { packageBody } from './render/render.ts';

type Point = Readonly<{ x: number; y: number }>;

interface Drawn {
  readonly kind: string;
  readonly box: Box;
  readonly opposite: boolean;
}

interface Outline {
  readonly over: OutlineKind;
  readonly box: Box;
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
  readonly outlines: readonly Outline[];
  /** The middle of a body that the user describes without picking an outline. */
  readonly center: Point;
  readonly twoFaced: boolean;
  /** The file or the AI says that nothing is fitted here. */
  readonly absent: 'file' | 'ai' | undefined;
  /** The pin header that its bare holes could take. */
  readonly header: Header | undefined;
}

type Sight = Pick<Question, 'absent' | 'body' | 'view'> & {
  readonly pads: readonly Pad[];
  readonly home: Part;
};

interface Imported {
  readonly board: Board;
  readonly found: PartEstimates | null;
}

const batch = 3;

// How often a perfect answer changed the estimate on 50 known boards. Some kinds are rare there, so
// each share is pulled towards a quarter.
const risks = {
  vague: 0.85,
  missing: 0.75,
  absent: 0.45,
  loose: 0.25,
  single: 0.1,
  plain: 0.05,
};

const sizeTolerance = 0.2;

// A smaller outline without pads is nearly always a mounting hole, and a smaller part that the file
// marks as not fitted is nearly always missing.
const large = 10;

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

const bareRow = (home: Part, side: Part, lands: readonly Pad[]) => {
  const holes = lands.map((pad) => across(side, home, within(side, pad)));

  return lands.every((pad) => pad.drill > 0) ? headerOf(holes) : undefined;
};

const isLarge = (box: Box | undefined) =>
  box !== undefined && Math.max(box.right - box.left, box.bottom - box.top) >= large;

const agrees = (body: Box, drawing: Box) => {
  const width = drawing.right - drawing.left;
  const height = drawing.bottom - drawing.top;

  return (
    Math.abs(body.right - body.left - width) <= sizeTolerance * width &&
    Math.abs(body.bottom - body.top - height) <= sizeTolerance * height
  );
};

/** Smaller holes only carry heat away. */
const isDrilled = (pads: readonly Pad[]) => pads.some((pad) => pad.drill >= smallestLeg);

const riskOf = ({ absent, body, home, pads, view }: Sight) => {
  if (absent) {
    return risks.absent;
  }

  if (!body) {
    const single = new Set(pads.map((pad) => pad.number)).size <= 1;

    const plain = isDrilled(pads) || !isLarge(view);

    return single && plain ? risks.single : risks.missing;
  }

  if (vague.has(body.kind)) {
    return risks.vague;
  }

  const drawing = around(home.layout?.fabrication.flat() ?? []);
  const differs = drawing !== undefined && !agrees(body.box, drawing);

  return isDrilled(pads) || differs ? risks.loose : risks.plain;
};

const weigh = (sight: Sight) => {
  const { left, right, top, bottom } = sight.view;

  return (Math.sqrt((right - left) * (bottom - top)) + 1) * riskOf(sight);
};

/** Tell whether the footprint can carry a part. A bare hole or a logo does not. */
const carries = ({ absent, body, lands, view }: Question) => {
  if (absent) {
    return isLarge(view);
  }

  return body !== undefined || lands.length > 0 || isLarge(view);
};

const outlinesOf = (home: Part, other: Part | undefined) =>
  outlineKinds.flatMap((over) => {
    const box = outlineOf(over, home, other);

    return box ? [{ over, box }] : [];
  });

const absenceOf = (part: Part): Question['absent'] => {
  if (unpopulated(part)) {
    return 'file';
  }

  return part.layout?.dnpEvidence === 'ai' ? 'ai' : undefined;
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

  const absent = absenceOf(home);
  const sight = { absent, body, home, pads: lands, view };

  return {
    package: home.package,
    references: [home.reference],
    weight: weigh(sight),
    lands: rings,
    lines,
    view,
    body,
    outlines: outlinesOf(home, other),
    center: middle(home, other),
    twoFaced: other !== undefined,
    absent,
    header: body || absent === 'file' ? undefined : bareRow(home, side, lands),
  };
};

const homes = (board: Board) => {
  const drawn = [...board.parts, ...board.back.parts].filter((part) => part.layout !== undefined);
  const asked = new Set(reached(drawn));

  return [false, true].flatMap((back) => {
    const far = boardFace(board, !back).parts.filter((part) => !part.layout);
    const others = new Map(far.map((part) => [footprintKey(part), part]));

    return boardFace(board, back)
      .parts.filter((part) => asked.has(part))
      .map((part) => inspect(part, others.get(footprintKey(part))));
  });
};

const ranked = new WeakMap<Board, readonly Question[]>();

/** List the footprints of a board, first those that are large, frequent and most likely to be wrong. */
export const questions = (board: Board): readonly Question[] => {
  const saved = ranked.get(board);

  if (saved) {
    return saved;
  }

  const groups = new Map<string, Question & { references: string[]; weight: number }>();

  const asked = new Set<string>();

  for (const found of homes(board)) {
    if (found && carries(found)) {
      asked.add(found.package);
    }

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

  // One answer reaches the whole group, so one part that needs the question is enough.
  const result = [...groups.values()]
    .filter((group) => asked.has(group.package))
    .toSorted((a, b) => b.weight - a.weight);

  ranked.set(board, result);

  return result;
};

const estimated = new WeakMap<PartEstimates, readonly Question[]>();

const centered = (asked: Question, center = asked.center): Question => ({ ...asked, center });

/**
 * List the footprints of a board as they look with the answers of the AI. A correction replaces such
 * an answer, so its body stands where the file alone would put it.
 */
const asking = ({ board, found }: Imported) => {
  if (!found) {
    return questions(board);
  }

  const saved = estimated.get(found);

  if (saved) {
    return saved;
  }

  const imported = questions(board);
  const centers = new Map(imported.map((asked) => [asked.package, asked.center]));

  const shown = questions(correct(board, found.estimates));
  const result = shown.map((asked) => centered(asked, centers.get(asked.package)));

  estimated.set(found, result);

  return result;
};

const keep = 'keep';
const none = 'none';

const answer = Schema.Struct({
  choice: Schema.Union([Schema.Literals([keep, none]), partKind]),
  width: Schema.String,
  height: Schema.String,
  opposite: Schema.Boolean,
  over: Schema.NullOr(outlineKind),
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
    over: null,
  };
};

const decode = Schema.decodeUnknownOption(correction);

/** Turn an answer into a correction. Return the footprint itself if its size is unusable. */
const settle = (footprint: string, { choice, width, height, opposite, over }: Answer) => {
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
    ...(over ? { over } : {}),
  });

  return found._tag === 'Some' ? found.value : footprint;
};

const messages = UiSchema.TaggedEnum({
  Answer: { package: Schema.String, answer },
  Arrived: {},
  Check: {},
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

const namesNote =
  'These names show several kinds. Parts named R, C, L or FB with two contacts keep the kind of their name. Your answer gives their size.';

const keepsNames = (choice: Answer['choice'], { references }: Question) =>
  choice !== keep && choice !== none && namesDecide(choice, references);

const partList = (references: readonly string[]) => {
  const rest = references.length - listed;

  return references.slice(0, listed).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
};

const path = (rings: readonly (readonly Point[])[], closed: boolean) =>
  rings
    .filter((ring) => ring.length > 0)
    .map((ring) => 'M' + ring.map(({ x, y }) => `${x},${y}`).join('L') + (closed ? 'Z' : ''))
    .join('');

const bodyBox = ({ body, center, outlines }: Question, given: Answer): Box | undefined => {
  if (given.choice === none) {
    return undefined;
  }

  if (given.choice === keep) {
    return body?.box;
  }

  const picked = outlines.find(({ over }) => over === given.over)?.box;

  const { x, y } = picked
    ? { x: (picked.left + picked.right) / 2, y: (picked.top + picked.bottom) / 2 }
    : center;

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

const outlineNames: Record<OutlineKind, string> = {
  fabrication: 'Part drawing',
  silkscreen: 'Printed outline',
  courtyard: 'Outer limit',
  contacts: 'Contacts',
};

const smallest = 0.1;
const likeness = 0.05;

const alike = (one: Box, two: Box) => {
  const sideways = (two.right - two.left) * likeness;
  const upright = (two.bottom - two.top) * likeness;

  return (
    Math.max(Math.abs(one.left - two.left), Math.abs(one.right - two.right)) <= sideways &&
    Math.max(Math.abs(one.top - two.top), Math.abs(one.bottom - two.bottom)) <= upright
  );
};

/** Leave out outlines that are too thin for a body or nearly the same as one before them. */
const distinct = (outlines: readonly Outline[]) => {
  const kept: Outline[] = [];

  for (const outline of outlines) {
    const { left, right, top, bottom } = outline.box;
    const wide = Math.min(right - left, bottom - top) >= smallest;

    if (wide && !kept.some(({ box }) => alike(outline.box, box))) {
      kept.push(outline);
    }
  }

  return kept;
};

const describes = ({ choice }: Answer) => choice !== keep && choice !== none;

/** Only a header has to stand on the holes that the user ticked, so another kind leaves them. */
const seatAfter = ({ header }: Question, { over }: Answer) =>
  header && over === 'contacts' ? null : over;

const offersOf = ({ outlines }: Question, given: Answer) =>
  (describes(given) ? distinct(outlines) : []).map(({ over, box }) => {
    const width = rounded(box.right - box.left);
    const height = rounded(box.bottom - box.top);

    return {
      box,
      area: (box.right - box.left) * (box.bottom - box.top),
      picked: given.over === over && given.width === width && given.height === height,
      name: outlineNames[over],
      size: `${width} × ${height} mm`,
      change: { over, width, height },
    };
  });

const chosen = (value: string): Answer['choice'] =>
  value === none ? none : (partKinds.find((kind) => kind === value) ?? keep);

const estimate = ({ absent, body, lands }: Question) => {
  if (absent) {
    return absent === 'ai'
      ? 'The AI says that nothing is fitted here.'
      : 'The file marks this part as not fitted.';
  }

  if (!body) {
    return `No body found. Only its ${lands.length > 0 ? 'pads show' : 'outline is known'}.`;
  }

  const width = rounded(body.box.right - body.box.left);
  const height = rounded(body.box.bottom - body.box.top);

  return `Estimated: ${nameOf(body.kind)}, ${width} × ${height} mm.`;
};

/** Return the choices that give no size. */
const standing = ({ absent, body }: Question) =>
  absent
    ? ([[keep, 'Not fitted']] as const)
    : ([
        [keep, body ? 'Keep estimate' : "I don't know"],
        [none, 'Not fitted'],
      ] as const);

const halts = {
  limit: ' The daily limit for AI was reached.',
  time: ' It took too long, so the AI stopped.',
  unavailable: ' The AI stopped answering.',
};

/** Say how far the AI came. */
const estimatesNote = ({ asked, sent, estimates, stopped }: PartEstimates) => {
  const source = sent === 0 ? ' These answers were saved before, so nothing was sent.' : '';
  const halt = stopped ? halts[stopped] : source;

  return `The AI recognised ${estimates.length} of ${asked} kinds of parts.${halt}`;
};

const heading = Html.ref('CheckHeading', 'h1');

/** The page before this one is gone, so a screen reader would lose its place. */
const arrive = Mount.make('FocusIntro', {}, (node: HTMLElement) =>
  Effect.sync(() => {
    node.focus();

    return messages.Arrived();
  }),
);

/** Offer to correct the parts that matter most before a private board opens. The user need not answer. */
export const partCheck = Html.component({
  name: 'PartCheck',
  props: Schema.Struct({
    board: boardSchema,
    /** What the AI says, if it was asked. */
    found: Schema.NullOr(partEstimates),
  }),
  model: Schema.Struct({
    checking: Schema.Boolean,
    shown: Schema.Int,
    answers: Schema.Record(Schema.String, answer),
    problem: Schema.NullOr(Schema.String),
  }),
  message: messages,
  events: UiSchema.TaggedEnum({ Open: { board: boardSchema } }),
}).make({
  init: () => ({ checking: false, shown: batch, answers: {}, problem: null }),
  update: {
    Answer: (step, message) =>
      step.evolve({
        answers: { ...step.model.answers, [message.package]: message.answer },
        problem: null,
      }),
    Arrived: (step) => step.model,
    // The button that had focus is gone, so a screen reader would lose its place.
    Check: (step) =>
      step.evolve({ checking: true }).run(HtmlCommand.focus(heading, () => Component.noop)),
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

      const { board, found } = step.props;
      const answers = [...(found?.estimates ?? []), ...changes];

      return step.emit({ _tag: 'Open', board: correct(board, answers) });
    },
  },
  view: (h, model) => {
    const asked = asking(h.props);

    if (!model.checking) {
      const open = h.button.class('primary').on('click', messages.Open());
      const skip = open.children('Open with estimates');
      const check = h.button.on('click', messages.Check()).children('Check parts');
      const hint = h.p('If you have the board or know its parts, you can correct them first.');
      const advice = asked.length > 0 ? [hint] : [];
      const { found } = h.props;
      const news = found ? [h.p(estimatesNote(found))] : [];
      const buttons = asked.length > 0 ? [skip, check] : [skip];
      const actions = h.div.class('choice').children(...buttons);
      const focus = arrive().pipe(Mount.map((message) => message));
      const title = h.h1.attr('tabindex', '-1').onMount(focus);

      return h.section
        .class('preview part-check')
        .children(
          title.children('Your board is ready'),
          ...news,
          h.p(
            'The file does not say how big parts are, so their bodies are estimates. A wrong body can hide a contact or show one that is covered, so the probe may name the wrong contact.',
          ),
          ...advice,
          actions,
        );
    }

    const card = (question: Question) => {
      const footprint = question.package;
      const answered = Object.hasOwn(model.answers, footprint);
      const given = (answered ? model.answers[footprint] : undefined) ?? untouched(question);

      const say = (change: Partial<Answer>) =>
        messages.Answer({ package: footprint, answer: { ...given, ...change } });

      const box = bodyBox(question, given);
      const offers = offersOf(question, given);
      const shown = [question.view, box ?? question.view, ...offers.map((offer) => offer.box)];
      const frame = around(shown.flatMap(corners)) ?? question.view;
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

      // The smallest outline lies on top, so a larger one around it does not take its clicks.
      const targets = offers
        .toSorted((a, b) => b.area - a.area)
        .map((offer) =>
          h.path
            .class('pick')
            .attr('d', path([corners(offer.box)], true))
            .on('click', say(offer.change)),
        );

      const drawing = h.svg
        .attr('viewBox', viewBox)
        .attr('role', 'img')
        .attr('aria-label', 'Pads and body of ' + footprint)
        .children(lands, lines, ...outline, ...targets);

      const option = (value: Answer['choice'], label: string) =>
        h.option
          .attr('value', value)
          .selected(given.choice === value)
          .children(label);

      const settled = standing(question).map(([value, label]) => option(value, label));
      const kinds = partKinds.map((kind) => option(kind, nameOf(kind)));

      const choice = h.select
        .attr('aria-label', 'What is ' + footprint)
        .on('change', ({ value }) =>
          say({ choice: chosen(value), over: seatAfter(question, given) }),
        )
        .children(...settled, ...kinds);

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

      const picks = offers.map(({ change, name, picked, size: extent }) => {
        const pressed = picked ? 'true' : 'false';

        return h.button
          .attr('aria-label', `${name} of ${footprint}, ${extent}`)
          .attr('aria-pressed', pressed)
          .on('click', say(change))
          .children(`${name} ${extent}`);
      });

      const hint = h.p('Click the outline that fits the body, or type its size.');
      const offered = picks.length > 0 ? [hint, h.div.class('choice').children(...picks)] : [];

      const details = describes(given)
        ? [...offered, h.div.class('choice').children(...sizes, ...sides)]
        : [];

      const notes = keepsNames(given.choice, question) ? [h.p(namesNote)] : [];

      const text = h.div.children(
        h.h2(partList(question.references)),
        h.p(footprint.slice(footprint.lastIndexOf(':') + 1)),
        h.p(estimate(question)),
        choice,
        ...details,
        ...notes,
      );

      return h.li.key(footprint).children(drawing, text);
    };

    const headerRow = ({ package: footprint, references, header }: Question) => {
      if (!header) {
        return [];
      }

      const { columns, rows, width, height } = header;
      const given = Object.hasOwn(model.answers, footprint) ? model.answers[footprint] : undefined;
      const ticked = given?.choice === 'header' && given.over === 'contacts';

      const wanted: Answer = {
        choice: ticked ? keep : 'header',
        width: rounded(width),
        height: rounded(height),
        opposite: false,
        over: ticked ? null : 'contacts',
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

    const title = h.h1.ref(heading).attr('tabindex', '-1').children('Check these parts');
    const alert = h.p.attr('role', 'alert').children(model.problem ?? '');

    return h.section
      .class('preview part-check')
      .children(
        title,
        h.p(
          'These footprints matter most. Correct only what you can check, and leave the rest as it is. One answer covers every part with that footprint.',
        ),
        h.p('Width and height are those of the body in the drawing, without its leads.'),
        ...undrawn,
        list,
        alert,
        actions,
      );
  },
});
