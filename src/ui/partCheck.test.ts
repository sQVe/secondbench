import { expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';

import raw from '../../boards/gm702b/board.json' with { type: 'json' };
import type { Board, Part } from '../core/board.ts';
import { correct } from '../core/correction.ts';
import { partCheck, questions } from './partCheck.ts';

const template = raw as unknown as Board;

const layout = {
  role: 'unknown',
  dnp: false,
  excludedFromBom: false,
  fabrication: [],
  courtyard: [],
};

const square = (x: number, y: number, half: number) => [
  { x: x - half, y: y - half },
  { x: x + half, y: y - half },
  { x: x + half, y: y + half },
  { x: x - half, y: y + half },
];

const part = (
  reference: string,
  name: string,
  reach: number,
  change: Partial<Part> = {},
): Part => ({
  footprintId: reference,
  x: 10,
  y: 10,
  reference,
  package: name,
  value: '',
  angle: 0,
  mounted: true,
  models: [],
  layout,
  pads: [10 - reach, 10 + reach].map((x, index) => ({
    x,
    y: 10,
    outline: [square(x, 10, 0.5)],
    id: reference + String(index),
    number: String(index + 1),
    net: '',
    width: 1,
    height: 1,
    drill: 0,
  })),
  ...change,
});

const boardOf = (...parts: Part[]): Board => ({
  ...template,
  parts,
  back: { ...template.back, parts: [] },
});

const fit = { kind: 'chip', evidence: 'fabrication', width: 6, height: 4, offsetX: 0, offset: 0 };
const body = part('U1', 'Lab:Drawn', 3, { fit });

const order = (board: Board) => questions(board).map((question) => question.package);

it('asks first about large, frequent and missing bodies', () => {
  const small = part('C1', 'Lab:Small', 0.6);
  const large = part('J1', 'Lab:Large', 9);
  const frequent = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'].map((name) => part(name, 'Lab:Often', 0.6));

  expect(order(boardOf(small, body, large, ...frequent))).toEqual([
    'Lab:Often',
    'Lab:Large',
    'Lab:Small',
    'Lab:Drawn',
  ]);
});

it('asks first about bodies of the kinds that are most often wrong', () => {
  const box = { ...fit, width: 6, height: 6 };
  const same = { ...layout, fabrication: [square(0, 0, 3)] };
  const differing = { ...layout, fabrication: [square(0, 0, 4)] };
  const [land] = part('J2', 'Lab:Drilled', 3).pads;
  const drilled = land ? [{ ...land, drill: 1 }] : [];

  const board = boardOf(
    part('U1', 'Lab:Agrees', 4, { fit: box, layout: same }),
    part('U2', 'Lab:Vague', 3, { fit: { ...box, kind: 'neutral' }, layout: same }),
    part('U3', 'Lab:Differs', 3, { fit: box, layout: differing }),
    part('J2', 'Lab:Drilled', 2, { fit: box, layout: same, pads: drilled }),
    part('J3', 'Lab:Missing', 3),
  );

  expect(order(board)).toEqual([
    'Lab:Vague',
    'Lab:Missing',
    'Lab:Differs',
    'Lab:Drilled',
    'Lab:Agrees',
  ]);
});

const agreeing = (half: number) => ({ ...layout, fabrication: [square(0, 0, half)] });

it('asks about a large part without contacts before likely estimates and holes', () => {
  const land = (drill: number) => {
    const [first] = part('J1', 'Lab:Drilled', 3).pads;

    return first ? [{ ...first, drill }] : [];
  };

  const chip = (reference: string, name: string, half: number, drill: number) =>
    part(reference, name, half, {
      fit: { ...fit, width: 2 * half, height: 2 * half },
      layout: agreeing(half),
      pads: land(drill),
    });

  const board = boardOf(
    chip('J1', 'Lab:Drilled', 8, 1),
    chip('U1', 'Lab:Cooled', 8, 0.2),
    part('H1', 'Lab:Hole', 0, { pads: land(3), layout: agreeing(6) }),
    part('U2', 'Lab:Display', 0, { pads: [], layout: agreeing(9) }),
    part('U3', 'Lab:Marked', 3, { layout: { ...agreeing(9), dnp: true } }),
  );

  expect(order(board)).toEqual([
    'Lab:Display',
    'Lab:Marked',
    'Lab:Drilled',
    'Lab:Hole',
    'Lab:Cooled',
  ]);
});

const outlined = (half: number) => ({ ...layout, courtyard: [square(0, 0, half)] });

it('asks about a part without pads only if its outline is larger than that of a hole', () => {
  const display = part('U2', 'Lab:Display', 0, { pads: [], layout: outlined(9) });
  const hole = part('H1', 'Lab:Hole', 0, { pads: [], layout: outlined(4) });
  const logo = part('G1', 'Lab:Logo', 0, { pads: [] });
  const drawing = { ...layout, fabrication: [square(0, 0, 8)] };
  const drawn = part('U3', 'Lab:Fab', 0, { pads: [], layout: drawing });

  expect(order(boardOf(display, hole, logo, drawn))).toEqual(['Lab:Display', 'Lab:Fab']);
});

it('asks about a large part marked as not fitted, unless its footprint is fitted elsewhere', () => {
  const large = { ...outlined(9), dnp: true };
  const alone = part('U2', 'Lab:Alone', 3, { layout: large });
  const shared = part('U3', 'Lab:Shared', 3, { layout: large });
  const fitted = part('U4', 'Lab:Shared', 3);
  const found = questions(boardOf(alone, shared, fitted));

  expect(found.map(({ references }) => references)).toEqual([['U2'], ['U4']]);
  expect(found.map(({ absent }) => absent)).toEqual(['file', undefined]);
});

it('lists every part that an answer reaches, if one of them is large', () => {
  const large = part('R1', 'Lab:Marked', 0.6, { layout: { ...outlined(8), dnp: true } });
  const small = part('C2', 'Lab:Marked', 0.6, { layout: { ...outlined(3), dnp: true } });
  const [found] = questions(boardOf(large, small));

  expect(found?.references).toEqual(['C2', 'R1']);
});

it('does not ask about small parts that the file marks as not fitted', () => {
  const flagged = part('U2', 'Lab:Flag', 3, { layout: { ...layout, dnp: true } });
  const named = part('U3', 'Lab:Value', 3, { layout: { ...layout, dnpEvidence: 'value' } });

  expect(order(boardOf(flagged, named, body))).toEqual(['Lab:Drawn']);
});

const holed = (name: string, places: readonly (readonly [number, number])[], change = {}) => {
  const [first] = part('J1', name, 1).pads;

  const pads = places.flatMap(([x, y], index) =>
    first
      ? [{ ...first, x, y, outline: [square(x, y, 0.5)], id: name + String(index), drill: 1 }]
      : [],
  );

  return part(name, name, 1, { pads, ...change });
};

const row = (count: number, pitch: number, y = 10) =>
  Array.from({ length: count }, (_, index) => [10 + index * pitch, y] as const);

const headers = (...parts: Part[]) => questions(boardOf(...parts)).map(({ header }) => header);

it('sizes a header by its holes, in the axes of the footprint', () => {
  const [single] = headers(holed('Lab:Row', row(4, 2.54)));
  const [double] = headers(holed('Lab:Two', [...row(3, 2), ...row(3, 2, 12)]));
  const [turned] = headers(holed('Lab:Turned', row(4, 2.54), { angle: 90 }));

  expect(single).toMatchObject({ columns: 4, rows: 1 });
  expect(single).toMatchObject({ width: 10.16, height: 2.54 });
  expect(double).toMatchObject({ columns: 3, rows: 2, width: 6, height: 4 });
  expect(turned).toMatchObject({ columns: 1, rows: 4 });
});

it('takes a pitch at its limit, whatever the rounding of the places', () => {
  const [fine] = headers(
    holed('Lab:Fine', [
      [3.1, 10],
      [4.1, 10],
    ]),
  );

  expect(fine).toMatchObject({ columns: 2, width: 2, height: 1 });
});

it('offers no header for a drawn part, surface lands or holes that no header fits', () => {
  const missing = [...row(3, 2), ...row(2, 2, 12)];
  const uneven = [...row(3, 2), [18, 10]] as const;
  const three = [...row(3, 2), ...row(3, 2, 12), ...row(3, 2, 14)];
  const oblong = [...row(3, 2), ...row(3, 2, 17.62)];
  const refused = [missing, uneven, three, oblong, row(2, 5.08), row(1, 1)];
  const parts = refused.map((places, index) => holed('Lab:H' + String(index), places));
  const drawn = holed('Lab:Fit', row(4, 2.54), { fit });

  expect(headers(...parts, drawn, part('R1', 'Lab:Flat', 1))).toEqual(
    Array.from({ length: 8 }, () => undefined),
  );
});

const kind = HtmlLocator.label('What is Lab:Drawn');
const width = HtmlLocator.label('Width of Lab:Drawn in mm');
const height = HtmlLocator.label('Height of Lab:Drawn in mm');
const open = HtmlLocator.role('button', { name: 'Open board' });
const skip = HtmlLocator.role('button', { name: 'Open with estimates' });
const check = HtmlLocator.role('button', { name: 'Advanced: correct kinds and sizes' });
const hint = Locator.text('If you have the board or know its parts, you can correct them first.');
const more = HtmlLocator.role('button', { name: 'Show more parts' });

it.effect('opens the board with its estimates without a question', () =>
  Effect.gen(function* () {
    const board = boardOf(body);
    const play = yield* HtmlPlay.make(partCheck, { board, found: null, looked: null });

    yield* play.expect(hint).toExist();
    yield* play.expect(kind).toBeAbsent();
    yield* play.click(skip);

    expect(play.root.emitted).toEqual([{ _tag: 'Open', board }]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('offers no check of a board without parts', () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.make(partCheck, { board: boardOf(), found: null, looked: null });

    yield* play.expect(skip).toExist();
    yield* play.expect(check).toBeAbsent();
    yield* play.expect(hint).toBeAbsent();
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('moves the focus to the heading of the questions', () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.make(partCheck, {
      board: boardOf(body),
      found: null,
      looked: null,
    });

    yield* play.click(check);
    yield* play.expect(HtmlLocator.role('heading', { name: 'Check these parts' })).toBeFocused();
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('opens the board unchanged if nothing is corrected', () =>
  Effect.gen(function* () {
    const board = boardOf(body);
    const play = yield* HtmlPlay.make(partCheck, { board, found: null, looked: null });
    yield* play.click(check);

    yield* play.expect(width).toBeAbsent();
    yield* play.click(open);

    expect(play.root.emitted).toEqual([{ _tag: 'Open', board }]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('opens the board with the corrected body, once its size is usable', () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.make(partCheck, {
      board: boardOf(body),
      found: null,
      looked: null,
    });

    yield* play.click(check);

    yield* play.change(kind, { value: 'sensor' });
    yield* play.expect(width).toHaveValue('6');
    yield* play.type(width, '');
    yield* play.click(open);

    yield* play
      .expect(HtmlLocator.role('alert'))
      .toHaveText('Give Lab:Drawn a width and a height from 0.1 to 600 mm.');

    expect(play.root.emitted).toEqual([]);

    yield* play.type(width, '5,5');
    yield* play.type(height, '2');
    yield* play.click(open);

    expect(play.root.emitted).toMatchObject([
      { board: { parts: [{ fit: { kind: 'sensor', corrected: true, width: 5.5, height: 2 } }] } },
    ]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('takes the size and the place of an outline that the user picks', () =>
  Effect.gen(function* () {
    const drawing = {
      ...layout,
      fabrication: [square(4, 0, 2)],
      silkscreen: { left: 1.95, top: -2.05, right: 6.05, bottom: 2.05 },
      courtyard: [square(0, 0, 8)],
    };

    const board = boardOf(part('U1', 'Lab:Drawn', 3, { fit, layout: drawing }));
    const play = yield* HtmlPlay.make(partCheck, { board, found: null, looked: null });
    const pick = HtmlLocator.role('button', { name: 'Part drawing of Lab:Drawn, 4 × 4 mm' });
    yield* play.click(check);

    yield* play.expect(pick).toBeAbsent();
    yield* play.change(kind, { value: 'module' });

    yield* play
      .expect(HtmlLocator.role('button', { name: 'Printed outline of Lab:Drawn, 4.1 × 4.1 mm' }))
      .toBeAbsent();

    yield* play
      .expect(HtmlLocator.role('button', { name: 'Outer limit of Lab:Drawn, 15.5 × 15.5 mm' }))
      .toExist();

    yield* play.click(pick);
    yield* play.expect(width).toHaveValue('4');
    yield* play.click(open);

    expect(play.root.emitted).toMatchObject([
      {
        board: {
          parts: [{ fit: { kind: 'module', width: 4, height: 4, offsetX: 4, offset: 0 } }],
        },
      },
    ]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('shows a whole outline that reaches past the rest of the footprint', () =>
  Effect.gen(function* () {
    const silkscreen = { left: -10, top: -2, right: 10, bottom: 18 };
    const board = boardOf(part('U1', 'Lab:Drawn', 3, { layout: { ...layout, silkscreen } }));
    const play = yield* HtmlPlay.make(partCheck, { board, found: null, looked: null });
    yield* play.click(check);
    yield* play.change(kind, { value: 'module' });

    yield* play
      .expect(HtmlLocator.role('img', { name: 'Pads and body of Lab:Drawn' }))
      .toHaveAttribute('viewBox', '-12 -4 24 24');
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('takes a part off the board that is not fitted', () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.make(partCheck, {
      board: boardOf(body),
      found: null,
      looked: null,
    });

    yield* play.click(check);

    yield* play.change(kind, { value: 'none' });
    yield* play.expect(width).toBeAbsent();
    yield* play.click(open);

    expect(play.root.emitted).toMatchObject([{ board: { parts: [{ mounted: false }] } }]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('fits a part that the file marks as not fitted, once the user describes it', () =>
  Effect.gen(function* () {
    const marked = { ...outlined(9), dnp: true };
    const board = boardOf(part('U2', 'Lab:Drawn', 3, { mounted: false, layout: marked }));
    const play = yield* HtmlPlay.make(partCheck, { board, found: null, looked: null });
    yield* play.click(check);

    yield* play.expect(Locator.text('The file marks this part as not fitted.')).toExist();
    yield* play.change(kind, { value: 'module' });
    yield* play.expect(width).toHaveValue('18');
    yield* play.click(open);

    expect(play.root.emitted).toMatchObject([
      { board: { parts: [{ mounted: true, layout: { dnp: false }, fit: { corrected: true } }] } },
    ]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('shows three footprints, and more on request', () =>
  Effect.gen(function* () {
    const parts = [1, 2, 3, 4].map((n) => part('U' + String(n), 'Lab:P' + String(n), n));

    const play = yield* HtmlPlay.make(partCheck, {
      board: boardOf(...parts),
      found: null,
      looked: null,
    });

    yield* play.click(check);
    const last = HtmlLocator.label('What is Lab:P1');

    yield* play.expect(HtmlLocator.label('What is Lab:P2')).toExist();
    yield* play.expect(last).toBeAbsent();
    yield* play.click(more);
    yield* play.expect(last).toExist();
    yield* play.expect(more).toBeAbsent();
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('asks about a footprint that is named like a property of every object', () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.make(partCheck, {
      board: boardOf(part('U1', 'constructor', 2)),
      found: null,
      looked: null,
    });

    yield* play.click(check);

    yield* play.expect(HtmlLocator.label('What is constructor')).toExist();
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('fits a header where the user ticks a bare row, and takes it back', () =>
  Effect.gen(function* () {
    const courtyard = [square(1, 3, 6)];
    const board = boardOf(holed('Lab:Row', row(4, 2.54), { layout: { ...layout, courtyard } }));
    const play = yield* HtmlPlay.make(partCheck, { board, found: null, looked: null });
    yield* play.click(check);
    const tick = HtmlLocator.role('checkbox', { name: 'Lab:Row: Row, 4 × 1 holes' });

    yield* play.expect(tick).toExist();
    yield* play.click(tick);
    yield* play.click(open);

    expect(play.root.emitted).toMatchObject([
      {
        board: { parts: [{ fit: { kind: 'header', corrected: true, width: 10.16, offset: 0 } }] },
      },
    ]);

    yield* play.click(tick);
    yield* play.click(open);

    expect(play.root.emitted[1]).toMatchObject({ board });
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('leaves the holes of a ticked row once the user says that it is something else', () =>
  Effect.gen(function* () {
    const courtyard = [square(1, 3, 6)];
    const board = boardOf(holed('Lab:Row', row(4, 2.54), { layout: { ...layout, courtyard } }));
    const play = yield* HtmlPlay.make(partCheck, { board, found: null, looked: null });
    yield* play.click(check);
    const tick = HtmlLocator.role('checkbox', { name: 'Lab:Row: Row, 4 × 1 holes' });
    const described = HtmlLocator.label('What is Lab:Row');
    yield* play.click(tick);
    yield* play.expect(tick).toBeChecked();
    yield* play.change(described, { value: 'module' });
    yield* play.change(described, { value: 'header' });
    yield* play.expect(tick).toBeChecked(false);
    yield* play.change(described, { value: 'module' });
    yield* play.click(open);

    expect(play.root.emitted).toMatchObject([
      { board: { parts: [{ fit: { type: 'module', offsetX: 1, offset: 3 } }] } },
    ]);
  }).pipe(Effect.provide(TestHost.layer())),
);

const chip = { package: 'Lab:Drawn', fitted: true, kind: 'chip', width: 3, height: 2 } as const;
const guess = { ...chip, opposite: false, confidence: 0.7 };

it.effect('opens the board with the answers of the AI, and says how far it came', () =>
  Effect.gen(function* () {
    const found = { asked: 23, sent: 1, estimates: [guess], stopped: 'limit' } as const;
    const play = yield* HtmlPlay.make(partCheck, { board: boardOf(body), found, looked: null });

    const note = Locator.text(
      'The AI recognised 1 of 23 kinds of parts. The daily limit for AI was reached.',
    );

    yield* play.expect(note).toExist();
    yield* play.click(skip);

    expect(play.root.emitted).toMatchObject([
      { board: { parts: [{ fit: { kind: 'chip', width: 3, confidence: 0.7 } }] } },
    ]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('says when the AI left out a part, and lets the user bring it back', () =>
  Effect.gen(function* () {
    const board = boardOf(part('U1', 'Lab:Drawn', 8, { fit }));

    const found = {
      asked: 1,
      sent: 1,
      estimates: [{ package: 'Lab:Drawn', fitted: false, confidence: 0.7 }],
    } as const;

    const play = yield* HtmlPlay.make(partCheck, { board, found, looked: null });

    yield* play.click(check);
    yield* play.expect(Locator.text('The AI says that nothing is fitted here.')).toExist();
    yield* play.change(kind, { value: 'chip' });
    yield* play.type(width, '6');
    yield* play.type(height, '4');
    yield* play.click(open);

    expect(play.root.emitted).toMatchObject([
      { board: { parts: [{ mounted: true, fit: { kind: 'chip', corrected: true } }] } },
    ]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('starts from what the user saw, and keeps it unless the user corrects it', () =>
  Effect.gen(function* () {
    const board = boardOf(body, part('S1', 'Lab:Small', 2, { fit: { ...fit, width: 3 } }));
    const found = { asked: 2, sent: 2, estimates: [guess] };

    const looked = [
      { ...guess, kind: 'socket', kindSeen: true },
      { package: 'Lab:Small', fitted: false },
    ] as const;

    const play = yield* HtmlPlay.make(partCheck, { board, found, looked });

    yield* play.expect(Locator.text('Estimated: Socket, 3 × 2 mm.')).toExist();
    yield* play.expect(Locator.text('You said that nothing is fitted here.')).toExist();
    yield* play.click(open);

    expect(play.root.emitted).toEqual([{ _tag: 'Open', board: correct(board, looked) }]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('puts the answer of the user in place of that of the AI', () =>
  Effect.gen(function* () {
    const board = boardOf(body);
    const found = { asked: 1, sent: 0, estimates: [guess] };
    const play = yield* HtmlPlay.make(partCheck, { board, found, looked: null });

    const note = Locator.text(
      'The AI recognised 1 of 1 kinds of parts. These answers were saved before, so nothing was sent.',
    );

    yield* play.expect(note).toExist();
    yield* play.click(check);
    yield* play.expect(Locator.text('Estimated: Chip, 3 × 2 mm.')).toExist();
    yield* play.change(kind, { value: 'sensor' });
    yield* play.type(width, '5');
    yield* play.click(open);

    const answer = { ...chip, kind: 'sensor', width: 5, opposite: false } as const;

    expect(play.root.emitted).toEqual([{ _tag: 'Open', board: correct(board, [answer]) }]);
  }).pipe(Effect.provide(TestHost.layer())),
);
