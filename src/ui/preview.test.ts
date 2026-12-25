import { afterEach, beforeEach, expect, it, vi } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlLocator, HtmlPlay, HtmlScene } from 'effect/ui/html/testing';
import { TestHost } from 'effect/ui/testing';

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
