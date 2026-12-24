import { expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { TestHost } from 'effect/ui/testing';

import raw from '../../boards/gm702b/board.json' with { type: 'json' };
import type { Board, Part } from '../core/board.ts';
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

it('does not ask about parts that the file marks as not fitted', () => {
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
const more = HtmlLocator.role('button', { name: 'Show more parts' });

it.effect('opens the board unchanged if nothing is corrected', () =>
  Effect.gen(function* () {
    const board = boardOf(body);
    const play = yield* HtmlPlay.make(partCheck, { board, earlier: [] });

    yield* play.expect(width).toBeAbsent();
    yield* play.click(open);

    expect(play.root.emitted).toEqual([{ _tag: 'Open', board, bodies: [], forgotten: [] }]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('opens the board with the corrected body, once its size is usable', () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.make(partCheck, { board: boardOf(body), earlier: [] });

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

it.effect('takes a part off the board that is not fitted', () =>
  Effect.gen(function* () {
    const play = yield* HtmlPlay.make(partCheck, { board: boardOf(body), earlier: [] });

    yield* play.change(kind, { value: 'none' });
    yield* play.expect(width).toBeAbsent();
    yield* play.click(open);

    expect(play.root.emitted).toMatchObject([{ board: { parts: [{ mounted: false }] } }]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('shows five footprints, and more on request', () =>
  Effect.gen(function* () {
    const parts = [1, 2, 3, 4, 5, 6].map((n) => part('U' + String(n), 'Lab:P' + String(n), n));
    const play = yield* HtmlPlay.make(partCheck, { board: boardOf(...parts), earlier: [] });
    const last = HtmlLocator.label('What is Lab:P1');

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
      earlier: [],
    });

    yield* play.expect(HtmlLocator.label('What is constructor')).toExist();
  }).pipe(Effect.provide(TestHost.layer())),
);

const known = {
  package: 'Lab:Drawn',
  fitted: true,
  kind: 'sensor',
  width: 5,
  height: 2,
  opposite: false,
} as const;

const elsewhere = { ...known, package: 'Lab:Elsewhere' };

it.effect('fills in the answers from earlier boards and shows them beside the questions', () =>
  Effect.gen(function* () {
    const names = [1, 2, 3, 4, 5].map((n) => part('U1' + String(n), 'Lab:P' + String(n), 9));
    const board = boardOf(body, ...names);
    const play = yield* HtmlPlay.make(partCheck, { board, earlier: [known, elsewhere] });

    yield* play.expect(width).toHaveValue('5');
    yield* play.expect(HtmlLocator.label('What is Lab:P5')).toExist();
    yield* play.expect(more).toBeAbsent();
    yield* play.click(open);

    expect(play.root.emitted).toMatchObject([
      {
        board: { parts: { 0: { fit: { kind: 'sensor', width: 5 } } } },
        bodies: [known],
        forgotten: [],
      },
    ]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('forgets an answer that the user takes back, but not for a part left out here', () =>
  Effect.gen(function* () {
    for (const [choice, forgotten] of [
      ['keep', ['Lab:Drawn']],
      ['none', []],
    ] as const) {
      const board = boardOf(body);
      const play = yield* HtmlPlay.make(partCheck, { board, earlier: [known, elsewhere] });

      yield* play.change(kind, { value: choice });
      yield* play.click(open);

      expect(play.root.emitted).toMatchObject([{ bodies: [], forgotten }]);
    }
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('fits a header where the user ticks a bare row, and takes it back', () =>
  Effect.gen(function* () {
    const courtyard = [square(1, 3, 6)];
    const board = boardOf(holed('Lab:Row', row(4, 2.54), { layout: { ...layout, courtyard } }));
    const play = yield* HtmlPlay.make(partCheck, { board, earlier: [] });
    const tick = HtmlLocator.role('checkbox', { name: 'Lab:Row: Row, 4 × 1 holes' });

    yield* play.expect(tick).toExist();
    yield* play.click(tick);
    yield* play.click(open);

    expect(play.root.emitted).toMatchObject([
      {
        board: { parts: [{ fit: { kind: 'header', corrected: true, width: 10.16, offset: 0 } }] },
        bodies: [{ kind: 'header', onContacts: true }],
      },
    ]);

    yield* play.click(tick);
    yield* play.click(open);

    expect(play.root.emitted[1]).toMatchObject({ board, bodies: [], forgotten: ['Lab:Row'] });
  }).pipe(Effect.provide(TestHost.layer())),
);
