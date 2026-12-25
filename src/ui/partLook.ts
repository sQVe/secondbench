import { Schema } from 'effect';
import { Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';

import { boardFace, boardSchema, boardviewPads, footprintKey } from '../core/board.ts';
import type { Board, Part } from '../core/board.ts';
import {
  across,
  around,
  correct,
  middle,
  outlineOf,
  partAnswer,
  partEstimates,
  reached,
} from '../core/correction.ts';
import type { Estimate, PartAnswer, PartEstimates } from '../core/correction.ts';
import { arrive, estimatesNote, nameOf, partList } from './partPage.ts';
import { packageBody } from './render/render.ts';

type Point = Readonly<{ x: number; y: number }>;

interface Spot {
  readonly center: Point;
  readonly radius: number;
}

/** One footprint that the AI is unsure about, with every place on the board that has it. */
interface Look {
  readonly package: string;
  readonly references: readonly string[];
  readonly spots: readonly Spot[];
  /** Whether the parts sit on the back of the board. */
  readonly back: boolean;
  /** Whether the AI expects the parts on the face that does not hold their footprint. */
  readonly opposite: boolean;
  /** The kind that the AI sees, or nothing if it says that no part is fitted. */
  readonly guess: string | undefined;
  /** Whether the user can tell the kind at a glance. */
  readonly telling: boolean;
}

interface Home {
  readonly part: Part;
  /** The same footprint seen from the other face. */
  readonly behind: Part | undefined;
  readonly back: boolean;
}

type Given = Readonly<Partial<Record<string, Choice>>>;

// On 50 known boards, the AI was less sure than this about 31% of the footprints and 80% of its
// mistakes.
const sure = 0.9;

const most = 3;

/** People tell these kinds apart at a glance, and the AI often mistakes one for another. */
const contacts = ['header', 'plug', 'socket'] as const;

const isContact = (kind: string) => contacts.some((name) => name === kind);

const choices = ['fitted', 'empty', 'unsure', 'other', 'header', 'framed', 'socket'] as const;
const choice = Schema.Literals(choices);

type Choice = typeof choice.Type;

const origin = { x: 0, y: 0, angle: 0 };

const homesOf = (board: Board) => {
  const drawn = [false, true].flatMap((back) => {
    const far = boardFace(board, !back).parts.filter((part) => !part.layout);
    const others = new Map(far.map((part) => [footprintKey(part), part]));

    return boardFace(board, back)
      .parts.filter((part) => part.layout)
      .map((part) => ({ part, behind: others.get(footprintKey(part)), back }));
  });

  const parts = reached(drawn.map(({ part }) => part));
  const asked = new Set(parts);

  return drawn.filter(({ part }) => asked.has(part));
};

const extentOf = ({ part, behind }: Home, estimate: Estimate) => {
  if (estimate.fitted) {
    return estimate;
  }

  const box =
    outlineOf('fabrication', part) ??
    outlineOf('courtyard', part) ??
    outlineOf('contacts', part, behind);

  return { width: box ? box.right - box.left : 0, height: box ? box.bottom - box.top : 0 };
};

const lookAt = (homes: readonly Home[], estimate: Estimate) => {
  const [first] = homes;

  // One answer covers every part with the footprint, but one view shows only one face.
  if (!first || homes.some(({ back }) => back !== first.back)) {
    return [];
  }

  const { width, height } = extentOf(first, estimate);

  const look: Look = {
    package: estimate.package,
    references: homes.map(({ part }) => part.reference),
    spots: homes.map((home) => ({
      center: across(home.part, origin, middle(home.part, home.behind)),
      radius: Math.hypot(width, height) / 2,
    })),
    back: first.back !== (estimate.fitted && estimate.opposite),
    opposite: estimate.fitted && estimate.opposite,
    guess: estimate.fitted ? estimate.kind : undefined,
    telling: estimate.fitted && isContact(estimate.kind),
  };

  // What an answer is worth: the area of the parts and how unsure the AI is.
  const extent = Math.sqrt(width * height) + 1;

  return [{ look, weight: (1 - estimate.confidence) * extent * homes.length }];
};

/** List the footprints that have a body without the AI. Only there can "Yes" bring back a part that the AI left out. */
const bodiedWithout = (board: Board) => {
  const parts = [...board.parts, ...board.back.parts].filter(
    (part) => part.mounted && packageBody(part) !== null,
  );

  return new Set(parts.map((part) => part.package));
};

const found = new WeakMap<PartEstimates, readonly Look[]>();

/** List the footprints that the AI is unsure about, first those that matter most. */
export const looks = (board: Board, estimates: PartEstimates): readonly Look[] => {
  const saved = found.get(estimates);

  if (saved) {
    return saved;
  }

  const homes = homesOf(correct(board, estimates.estimates));
  const bodied = bodiedWithout(board);

  const result = estimates.estimates
    .filter(({ confidence }) => confidence < sure)
    .filter((estimate) => estimate.fitted || bodied.has(estimate.package))
    .flatMap((estimate) => {
      const same = homes.filter(({ part }) => part.package === estimate.package);

      return lookAt(same, estimate);
    })
    .toSorted((a, b) => b.weight - a.weight)
    .slice(0, most)
    .map(({ look }) => look);

  found.set(estimates, result);

  return result;
};

/** Return the answer about a footprint. Its name can be that of a property of every object. */
const saidOf = (given: Given, footprint: string) =>
  Object.hasOwn(given, footprint) ? given[footprint] : undefined;

/** Return the kind that the user tells by looking. */
const kindOf = (said: Choice, guess: string) => {
  // Connectors for a cable, such as those from JST, have pins in a frame and count as sockets.
  if (said === 'framed') {
    return guess === 'plug' ? guess : 'socket';
  }

  return said === 'other' || said === 'header' || said === 'socket' ? said : undefined;
};

const saw = (estimate: Estimate, said: Choice | undefined): readonly PartAnswer[] => {
  if (said === undefined || said === 'unsure') {
    return [estimate];
  }

  if (said === 'empty') {
    return [{ package: estimate.package, fitted: false }];
  }

  // The AI gave no body for a part that it left out, so the file alone decides.
  if (!estimate.fitted) {
    return [];
  }

  const kind = kindOf(said, estimate.kind);

  return kind ? [{ ...estimate, kind, kindSeen: true }] : [estimate];
};

/** Put what the user sees in place of what the AI says. The size stays an estimate of the AI. */
export const seen = (estimates: readonly Estimate[], given: Given): readonly PartAnswer[] =>
  estimates.flatMap((estimate) => {
    const said = saidOf(given, estimate.package);

    return saw(estimate, said);
  });

const path = (rings: readonly (readonly Point[])[]) =>
  rings
    .filter((ring) => ring.length > 0)
    .map((ring) => 'M' + ring.map(({ x, y }) => `${x},${y}`).join('L') + 'Z')
    .join('');

const artwork = new WeakMap<Board, Map<boolean, string>>();

const landsOf = (board: Board, back: boolean) => {
  const faces = artwork.get(board) ?? new Map<boolean, string>();

  const draw = () => {
    const pads = boardFace(board, back).parts.flatMap(boardviewPads);
    const rings = pads.flatMap((pad) => pad.outline);

    return path(rings);
  };

  const lands = faces.get(back) ?? draw();

  faces.set(back, lands);
  artwork.set(board, faces);

  return lands;
};

const guessOf = (kind: string | undefined) => {
  if (kind === undefined) {
    return 'no part';
  }

  return kind === 'other' ? 'a part, but not which kind' : nameOf(kind);
};

const marginShare = 0.05;

/** A mark of this share of the board is still easy to see. */
const markShare = 0.03;

const words = {
  fitted: ['Yes', 'Yes'],
  empty: ['No, it is empty', 'No, they are empty'],
  unsure: ["I can't tell", "I can't tell"],
} as const;

const tiles = [
  { said: 'header', label: 'Pins', drawing: 'M5,30V10M15,30V10M25,30V10M35,30V10M1,22H39V30H1Z' },
  { said: 'framed', label: 'Pins in a frame', drawing: 'M1,8V30H39V8M10,30V14M20,30V14M30,30V14' },
  {
    said: 'socket',
    label: 'Holes or an opening',
    drawing: 'M1,8H39V30H1ZM7,14H13V20H7ZM17,14H23V20H17ZM27,14H33V20H27Z',
  },
  {
    said: 'empty',
    label: 'Only bare metal',
    drawing:
      'M5,20a4,4 0 1,0 8,0a4,4 0 1,0 -8,0M16,20a4,4 0 1,0 8,0a4,4 0 1,0 -8,0M27,20a4,4 0 1,0 8,0a4,4 0 1,0 -8,0',
  },
] as const;

const messages = UiSchema.TaggedEnum({
  Arrived: {},
  Say: { package: Schema.String, said: choice },
  Finish: { advanced: Schema.Boolean },
});

/** Ask what the user sees where the AI is unsure. The user can skip every question. */
export const partLook = Html.component({
  name: 'PartLook',
  props: Schema.Struct({ board: boardSchema, found: partEstimates }),
  model: Schema.Struct({ given: Schema.Record(Schema.String, choice) }),
  message: messages,
  events: UiSchema.TaggedEnum({
    Done: { answers: Schema.Array(partAnswer), advanced: Schema.Boolean },
  }),
}).make({
  init: () => ({ given: {} }),
  update: {
    Arrived: (step) => step.model,
    Say: (step, { package: footprint, said }) =>
      step.evolve({ given: { ...step.model.given, [footprint]: said } }),
    Finish: (step, { advanced }) => {
      const answers = seen(step.props.found.estimates, step.model.given);

      return step.emit({ _tag: 'Done', answers, advanced });
    },
  },
  view: (h, model) => {
    const { board, found: estimates } = h.props;

    const frame = around(board.outline.flat()) ?? {
      left: 0,
      top: 0,
      right: board.width,
      bottom: board.height,
    };

    const longest = Math.max(frame.right - frame.left, frame.bottom - frame.top);
    const margin = longest * marginShare;

    const viewBox = [
      frame.left - margin,
      frame.top - margin,
      frame.right - frame.left + 2 * margin,
      frame.bottom - frame.top + 2 * margin,
    ].join(' ');

    const picture = ({ back, references, spots }: Look) => {
      const edge = h.path.class('edge').attr('d', path(board.outline));
      const lands = h.path.class('lands').attr('d', landsOf(board, back));

      const marks = spots.map(({ center, radius }) =>
        h.circle.class('mark').attrs({
          cx: String(center.x),
          cy: String(center.y),
          r: String(Math.max(radius, longest * markShare)),
        }),
      );

      const side = back ? 'back' : 'front';

      // The user turns the board over, so left and right change places.
      const turned = back
        ? `matrix(-1 0 0 1 ${frame.left + frame.right} 0)`
        : 'matrix(1 0 0 1 0 0)';

      const drawing = h.g.attr('transform', turned).children(edge, lands, ...marks);

      return h.svg
        .attr('viewBox', viewBox)
        .attr('role', 'img')
        .attr('aria-label', `Where ${partList(references)} sits on the ${side} of the board`)
        .children(drawing);
    };

    const ask = (look: Look) => {
      const { package: footprint, references, spots, back, opposite, guess, telling } = look;
      const given = saidOf(model.given, footprint);
      const several = spots.length > 1;

      const button = (said: Choice) => {
        const pressed = given === said ? 'true' : 'false';

        return h.button
          .attr('aria-pressed', pressed)
          .on('click', messages.Say({ package: footprint, said }));
      };

      const plain = (said: keyof typeof words) =>
        button(said).children(words[said][Number(several)]);

      const pictured = tiles.map(({ said, label, drawing }) => {
        const icon = h.svg.attr('viewBox', '0 0 40 36').attr('aria-hidden', 'true');

        const line = h.path.attr('d', drawing);

        return button(said).children(icon.children(line), label);
      });

      const spot = several ? `at the ${spots.length} marked spots` : 'at the marked spot';
      const fitted = several ? `Are parts fitted ${spot}?` : `Is a part fitted ${spot}?`;

      const side = back
        ? 'Turn the board over and look at its back.'
        : 'Look at the front of the board.';

      const named = several ? 'names' : 'name';
      const question = telling ? `What do you see ${spot}?` : fitted;
      const differ = several ? ` If the spots differ, choose "I can't tell".` : '';

      const turned = opposite ? ` If only the other side has a part, choose "I can't tell".` : '';

      const other = button('other').children('Something else');

      const answers = telling
        ? [
            h.div.class('tiles').children(...pictured),
            h.div.class('choice').children(other, plain('unsure')),
          ]
        : [h.div.class('choice').children(plain('fitted'), plain('empty'), plain('unsure'))];

      const text = h.div.children(
        h.h2(question),
        h.p(`${side} The board may show the ${named} ${partList(references)}.${differ}${turned}`),
        h.p(`AI guess: ${guessOf(guess)}.`),
        ...answers,
      );

      return h.li.key(footprint).children(picture(look), text);
    };

    const focus = arrive().pipe(Mount.map(() => messages.Arrived()));
    const title = h.h1.attr('tabindex', '-1').onMount(focus).children('Look at your board');
    const finish = h.button.class('primary').on('click', messages.Finish({ advanced: false }));
    const open = finish.children('Open board');
    const more = h.button.on('click', messages.Finish({ advanced: true }));
    const advanced = more.children('Advanced: correct kinds and sizes');
    const actions = h.div.class('choice').children(open, advanced);
    const questions = looks(board, estimates).map(ask);

    return h.section
      .class('preview part-check')
      .children(
        title,
        h.p(estimatesNote(estimates)),
        h.p('The AI is unsure here. You can skip every question.'),
        h.ul.children(...questions),
        actions,
      );
  },
});
