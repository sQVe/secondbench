import { expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';

import raw from '../../boards/gm702b/board.json' with { type: 'json' };
import type { Board, Part } from '../core/board.ts';
import type { Estimate } from '../core/correction.ts';
import { looks, partLook, seen } from './partLook.ts';

const template = raw as unknown as Board;

const layout = {
  role: 'unknown',
  dnp: false,
  excludedFromBom: false,
  fabrication: [],
  courtyard: [],
};

const part = (reference: string, name: string, x = 10): Part => ({
  footprintId: reference,
  x,
  y: 10,
  reference,
  package: name,
  value: '',
  angle: 0,
  mounted: true,
  models: [],
  layout,
  pads: [],
});

const boardOf = (parts: readonly Part[], behind: readonly Part[] = []): Board => ({
  ...template,
  parts,
  back: { ...template.back, parts: behind },
});

const body = { fitted: true, width: 4, height: 4, opposite: false } as const;

const switches = { ...body, package: 'Lab:Switch', kind: 'switch', confidence: 0.7 } as const;
const pins: Estimate = { ...body, package: 'Lab:Pins', kind: 'header', confidence: 0.6 };
const none: Estimate = { package: 'Lab:None', fitted: false, confidence: 0.5 };

const foundOf = (...estimates: Estimate[]) => ({ asked: 9, sent: 9, estimates });

const names = (board: Board, ...estimates: Estimate[]) =>
  looks(board, foundOf(...estimates)).map((look) => look.package);

it('asks only where the AI is unsure, and first where an answer changes most', () => {
  const board = boardOf([
    part('S1', 'Lab:Switch'),
    part('S2', 'Lab:Switch', 20),
    part('J1', 'Lab:Pins'),
    part('U1', 'Lab:None'),
  ]);

  // U1 has no body of its own, so "Yes" would do nothing.
  expect(names(board, none, pins, switches)).toEqual(['Lab:Switch', 'Lab:Pins']);

  const fit = { kind: 'chip', evidence: 'fabrication', ...body, offsetX: 0, offset: 0 };
  const bodied = boardOf([{ ...part('U1', 'Lab:None'), fit }]);

  expect(names(bodied, none)).toEqual(['Lab:None']);
  expect(names(board, { ...switches, confidence: 0.9 }, pins)).toEqual(['Lab:Pins']);
  expect(names(board, { ...pins, package: 'Lab:Elsewhere' })).toEqual([]);
});

it('asks three questions at most', () => {
  const letters = ['A', 'B', 'C', 'D'];
  const board = boardOf(letters.map((letter) => part(letter + '1', letter)));

  const estimates = letters.map((letter, index): Estimate => {
    const width = index + 1;

    return {
      package: letter,
      fitted: true,
      kind: 'chip',
      width,
      height: 4,
      opposite: false,
      confidence: 0.7,
    };
  });

  expect(names(board, ...estimates)).toEqual(['D', 'C', 'B']);
});

it('shows the face that holds the bodies', () => {
  const board = boardOf([part('S1', 'Lab:Switch')], [part('J1', 'Lab:Pins')]);

  const sides = (opposite: boolean) =>
    looks(board, foundOf({ ...switches, opposite }, { ...pins, opposite })).map(({ back }) => back);

  // The pins on the back come first, because the AI is less sure of them.
  expect(sides(false)).toEqual([true, false]);
  expect(sides(true)).toEqual([false, true]);
});

it('leaves out a footprint on both faces, because one answer would cover unseen parts', () => {
  const board = boardOf([part('S1', 'Lab:Switch')], [part('S2', 'Lab:Switch')]);

  expect(names(board, switches)).toEqual([]);
});

it('takes pins in a frame for a socket, unless the AI saw a plug', () => {
  const kinds = (['header', 'plug'] as const).map((kind) =>
    seen([{ ...pins, kind }], { 'Lab:Pins': 'framed' }),
  );

  expect(kinds).toMatchObject([[{ kind: 'socket' }], [{ kind: 'plug' }]]);
});

it('takes a kind from the user and keeps the size as an estimate', () => {
  const estimates = [pins, switches, none];

  expect(seen(estimates, {})).toEqual(estimates);
  expect(seen(estimates, { 'Lab:Switch': 'unsure', 'Lab:None': 'unsure' })).toEqual(estimates);

  expect(
    seen(estimates, { 'Lab:Pins': 'socket', 'Lab:Switch': 'empty', 'Lab:None': 'fitted' }),
  ).toEqual([
    { ...pins, kind: 'socket', kindSeen: true },
    { package: 'Lab:Switch', fitted: false },
  ]);
});

const button = (name: string) => HtmlLocator.role('button', { name });

it.effect('opens the board with what the user sees', () =>
  Effect.gen(function* () {
    const board = boardOf([
      part('S1', 'Lab:Switch'),
      part('S2', 'Lab:Switch', 20),
      part('J1', 'Lab:Pins'),
    ]);

    const play = yield* HtmlPlay.make(partLook, { board, found: foundOf(pins, switches) });

    yield* play.expect(Locator.text('Are parts fitted at the 2 marked spots?')).toExist();
    yield* play.expect(Locator.text('What do you see at the marked spot?')).toExist();
    yield* play.expect(Locator.text('AI guess: Switch.')).toExist();
    yield* play.click(button('No, they are empty'));
    yield* play.click(button('Holes or an opening'));
    yield* play.expect(button('Holes or an opening')).toHaveAttribute('aria-pressed', 'true');
    yield* play.expect(button('Pins')).toHaveAttribute('aria-pressed', 'false');
    yield* play.click(button('Open board'));

    const answers = [
      { ...pins, kind: 'socket', kindSeen: true },
      { package: 'Lab:Switch', fitted: false },
    ];

    expect(play.root.emitted).toEqual([{ _tag: 'Done', answers, advanced: false }]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('needs no answer', () =>
  Effect.gen(function* () {
    const board = boardOf([part('J1', 'Lab:Pins')]);
    const play = yield* HtmlPlay.make(partLook, { board, found: foundOf(pins) });

    yield* play.click(button('Advanced: correct kinds and sizes'));

    expect(play.root.emitted).toEqual([{ _tag: 'Done', answers: [pins], advanced: true }]);
  }).pipe(Effect.provide(TestHost.layer())),
);
