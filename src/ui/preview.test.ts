import { afterEach, beforeEach, expect, it, vi } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlLocator, HtmlPlay, HtmlScene } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';

import board from '../../boards/gm702b/board.json';
import { layoutLimit } from '../core/board.ts';
import { preview, session } from './preview.ts';

const picker = HtmlLocator.label('KiCad layout');
const status = HtmlLocator.role('status');
const accept = HtmlLocator.role('button', { name: 'Preview with estimated outline' });
const cancel = HtmlLocator.role('button', { name: 'Cancel' });
const stop = HtmlLocator.role('button', { name: 'Cancel import' });

const estimate = { width: 99.96, height: 150, basis: 'edge' };

const offer =
  'KiCad cannot close the board outline. Its outer edge measures 100.0 × 150.0 mm. Use it for this preview? Some cutouts may be missing. Your file will stay unchanged.';

const otherOffer = offer.replace('100.0 × 150.0', '40.0 × 30.5');

const layout = (text: string) => new File([text], 'board.kicad_pcb');
const offered = async () => Response.json(estimate, { status: 409 });

const otherOffered = async () =>
  Response.json({ width: 40, height: 30.5, basis: 'edge' }, { status: 409 });

const opened = async () => Response.json({ ...board, outlineEstimated: 'edge' });

let answers: (() => Promise<Response>)[] = [];
let sent: string[] = [];

beforeEach(() => {
  answers = [];
  sent = [];

  vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
    sent.push(path + ' ' + (await new Response(options.body).text()));
    const answer = answers.shift();

    if (!answer) {
      throw new Error('Unexpected request');
    }

    return answer();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const start = Effect.gen(function* () {
  const play = yield* HtmlPlay.make(preview, {});

  yield* play.mounted(session, { _tag: 'Session', signedIn: true, status: '' });

  return play;
});

const known = HtmlLocator.role('button', { name: 'No, use only the saved answers' });
const agree = HtmlLocator.role('button', { name: 'Yes, use AI' });
const refuse = HtmlLocator.role('button', { name: 'No, open without AI' });
const halt = HtmlLocator.role('button', { name: 'Stop' });
const proposed = { ...board, estimable: 23 };

const estimated = {
  asked: 23,
  sent: 23,
  estimates: [{ package: 'Lab:Part', fitted: false, confidence: 0.7 }],
};

it.effect('says that a sign-in link is stale only while signed out', () =>
  Effect.gen(function* () {
    for (const [signedIn, text] of [
      [false, 'This sign-in link was already used or has expired. Get a new one.'],
      [true, ''],
    ] as const) {
      const play = yield* HtmlPlay.make(preview, { staleLink: true });

      yield* play.mounted(session, { _tag: 'Session', signedIn, status: '' });
      yield* play.expect(status).toHaveText(text);
    }
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('tells an unreadable file, a broken answer and a lost server apart', () =>
  Effect.gen(function* () {
    const play = yield* start;
    const unreadable = layout('gone');
    const garbled = 'The server sent an answer this page cannot read. Restart it and reload.';

    Object.defineProperty(unreadable, 'arrayBuffer', {
      value: async () => {
        throw new DOMException('Changed on disk', 'NotReadableError');
      },
    });

    yield* play.change(picker, { files: [unreadable] });
    yield* play.expect(status).toHaveText('The browser could not read this file. Choose it again.');
    expect(sent).toEqual([]);

    for (const [answer, text] of [
      [async () => Response.json({ width: 'wide' }), garbled],
      [async () => Response.json({ size: 'small' }, { status: 409 }), garbled],
      [async () => new Response('<html>'), garbled],
      [
        async () => {
          throw new TypeError('Failed to fetch');
        },
        'Import interrupted. Check the server and try again.',
      ],
    ] as const) {
      answers = [answer];
      yield* play.change(picker, { files: [layout('sent')] });
      yield* play.expect(status).toHaveText(text);
    }
  }).pipe(Effect.provide(TestHost.layer())),
);

const settled = (check: () => void) => Effect.promise(() => vi.waitFor(check));

const sized = (size: number) => {
  const file = new File(['layout'], 'board.kicad_pcb');

  Object.defineProperty(file, 'size', { value: size });

  return file;
};

it.effect('imports a layout of up to 32 MiB and refuses a larger one before uploading it', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(preview, {});

    scene
      .mounted(session, { _tag: 'Session', signedIn: true, status: '' })
      .change(picker, { files: [sized(layoutLimit + 1)] })
      .expect(status)
      .toHaveText('Choose a non-empty layout up to 32 MiB.')
      .change(picker, { files: [sized(layoutLimit)] })
      .expect(status)
      .toHaveText('Importing layout…')
      .click(stop)
      .expect(status)
      .toHaveText('Import cancelled.');
  }),
);

it.effect('estimates an outline only after consent, and only for the bytes that were offered', () =>
  Effect.gen(function* () {
    answers = [offered, opened];
    const play = yield* start;
    const file = layout('changed on disk');

    Object.defineProperty(file, 'arrayBuffer', { value: () => new Blob(['first']).arrayBuffer() });
    yield* play.expect(accept).toBeAbsent();
    yield* play.change(picker, { files: [file] });

    yield* settled(() => {
      expect(sent).toEqual(['/api/preview first']);
    });

    yield* play.expect(status).toHaveText(offer);
    yield* play.expect(stop).toBeAbsent();
    yield* play.click(accept);

    yield* settled(() => {
      expect(sent).toEqual(['/api/preview first', '/api/preview/estimate-outline first']);

      expect(play.root.emitted).toMatchObject([
        { _tag: 'Open', board: { outlineEstimated: 'edge' } },
      ]);
    });
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('says that a layout has no board edge before it offers a rectangle', () =>
  Effect.gen(function* () {
    answers = [async () => Response.json({ ...estimate, basis: 'parts' }, { status: 409 })];
    const play = yield* start;
    yield* play.change(picker, { files: [layout('no edge')] });

    yield* settled(() => {
      expect(sent).toEqual(['/api/preview no edge']);
    });

    yield* play
      .expect(status)
      .toHaveText(
        'This layout has no board edge. A rectangle around its parts measures 100.0 × 150.0 mm. Use it for this preview? The real board can have another size and shape. Your file will stay unchanged.',
      );

    yield* play.expect(accept).toExist();
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('forgets the offer when it is declined, replaced or fails', () =>
  Effect.gen(function* () {
    const play = yield* start;

    answers = [offered];
    yield* play.change(picker, { files: [layout('declined')] });
    yield* play.expect(status).toHaveText(offer);
    yield* play.click(cancel);
    yield* play.expect(accept).toBeAbsent();
    yield* play.expect(status).toHaveText('Import cancelled.');

    answers = [offered];
    yield* play.change(picker, { files: [layout('replaced')] });
    yield* play.expect(status).toHaveText(offer);
    yield* play.change(picker, { files: [new File(['notes'], 'notes.txt')] });
    yield* play.expect(accept).toBeAbsent();
    yield* play.expect(status).toHaveText('Choose one .kicad_pcb layout.');

    answers = [offered, otherOffered];
    yield* play.change(picker, { files: [layout('older')] });
    yield* play.expect(status).toHaveText(offer);
    yield* play.change(picker, { files: [layout('newer')] });
    yield* play.expect(status).toHaveText(otherOffer);

    answers = [async () => new Response('An import is running.', { status: 429 })];
    yield* play.click(accept);
    yield* play.expect(status).toHaveText('An import is running.');
    yield* play.expect(accept).toBeAbsent();

    expect(sent).toEqual([
      '/api/preview declined',
      '/api/preview replaced',
      '/api/preview older',
      '/api/preview newer',
      '/api/preview/estimate-outline newer',
    ]);

    expect(play.root.emitted).toEqual([]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('ignores an offer or a board that arrives after cancelling', () =>
  Effect.gen(function* () {
    const slowOffer = Promise.withResolvers<Response>();
    const slowBoard = Promise.withResolvers<Response>();
    const play = yield* start;

    answers = [() => slowOffer.promise, offered, () => slowBoard.promise];
    yield* play.change(picker, { files: [layout('first')] });
    yield* play.expect(picker).toBeDisabled();
    yield* play.click(stop);
    slowOffer.resolve(yield* Effect.promise(offered));
    yield* play.expect(status).toHaveText('Import cancelled.');
    yield* play.expect(accept).toBeAbsent();

    yield* play.change(picker, { files: [layout('second')] });
    yield* play.click(accept);
    yield* play.expect(accept).toBeAbsent();
    yield* play.click(stop);
    slowBoard.resolve(yield* Effect.promise(opened));
    yield* play.expect(status).toHaveText('Import cancelled.');
    expect(play.root.emitted).toEqual([]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('asks the AI only after consent, and only about the bytes that were imported', () =>
  Effect.gen(function* () {
    answers = [offered, async () => Response.json(proposed)];
    const play = yield* start;

    yield* play.change(picker, { files: [layout('first')] });
    yield* play.click(accept);
    yield* play.expect(agree).toExist();
    expect(sent).toEqual(['/api/preview first', '/api/preview/estimate-outline first']);
    expect(play.root.emitted).toEqual([]);

    answers = [async () => Response.json(estimated)];
    yield* play.click(agree);

    yield* settled(() => {
      expect(sent.at(-1)).toBe('/api/preview/estimate-outline-and-parts first');

      expect(play.root.emitted).toMatchObject([
        { _tag: 'Open', board: { estimable: 23 }, found: estimated },
      ]);
    });
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('opens the board without the AI, also after it was stopped or failed', () =>
  Effect.gen(function* () {
    const slow = Promise.withResolvers<Response>();
    const play = yield* start;

    answers = [
      async () => Response.json(proposed),
      () => slow.promise,
      async () => new Response('An import is running.', { status: 429 }),
    ];

    yield* play.change(picker, { files: [layout('first')] });
    yield* play.click(agree);
    yield* play.expect(status).toHaveText('Asking about 23 kinds of parts…');
    yield* play.expect(agree).toBeDisabled();
    yield* play.click(halt);
    slow.resolve(Response.json(estimated));

    yield* play
      .expect(status)
      .toHaveText('Stopped asking the AI. The answers so far could not be read.');

    expect(sent.at(-1)).toBe('/api/preview first');

    answers = [async () => new Response('An import is running.', { status: 429 })];
    yield* play.click(agree);
    yield* play.expect(status).toHaveText('An import is running.');
    expect(sent.at(-1)).toBe('/api/preview/estimate-parts first');
    expect(play.root.emitted).toEqual([]);
    yield* play.click(refuse);

    yield* settled(() => {
      expect(play.root.emitted).toMatchObject([{ board: { estimable: 23 }, found: null }]);
    });
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('says why the board is gone when the session ends before the AI is asked', () =>
  Effect.gen(function* () {
    const play = yield* start;

    answers = [
      async () => Response.json(proposed),
      async () => new Response('Sign in to open a private board.', { status: 401 }),
    ];

    yield* play.change(picker, { files: [layout('first')] });
    yield* play.click(agree);
    yield* play.expect(status).toHaveText('Sign in to open a private board.');
    yield* play.expect(agree).toBeAbsent();
    // The page does not check the session again, because that would clear the reason.
    expect(sent).toHaveLength(2);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('keeps the answers that came before the user stopped the AI', () =>
  Effect.gen(function* () {
    const slow = Promise.withResolvers<Response>();
    const saved = { ...estimated, sent: 0 };
    const play = yield* start;

    answers = [
      async () => Response.json(proposed),
      () => slow.promise,
      async () => Response.json({ ...board, estimable: 22, saved }),
    ];

    yield* play.change(picker, { files: [layout('first')] });
    yield* play.click(agree);
    yield* play.click(halt);
    yield* play.expect(status).toHaveText('Stopped asking the AI.');
    yield* play.click(known);

    yield* settled(() => {
      expect(play.root.emitted).toMatchObject([{ board: { estimable: 22 }, found: saved }]);
    });
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('uses saved answers without a question, and asks only about the parts without one', () =>
  Effect.gen(function* () {
    const saved = { ...estimated, sent: 0 };
    const play = yield* start;

    answers = [async () => Response.json({ ...board, saved })];
    yield* play.change(picker, { files: [layout('known')] });

    yield* settled(() => {
      expect(play.root.emitted).toMatchObject([{ _tag: 'Open', found: saved }]);
    });

    const second = yield* start;

    answers = [async () => Response.json({ ...board, estimable: 4, saved })];
    yield* second.change(picker, { files: [layout('changed')] });

    yield* second
      .expect(
        Locator.text(
          'We have saved answers about 1 kinds of parts, and none about 4. We would send only those without an answer.',
        ),
      )
      .toExist();

    yield* second.click(known);

    yield* settled(() => {
      expect(second.root.emitted).toMatchObject([{ _tag: 'Open', found: saved }]);
    });

    expect(sent).toEqual(['/api/preview known', '/api/preview changed']);
  }).pipe(Effect.provide(TestHost.layer())),
);
