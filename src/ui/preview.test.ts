import { afterEach, beforeEach, expect, it, vi } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlLocator, HtmlPlay, HtmlScene } from 'effect/ui/html/testing';
import { TestHost } from 'effect/ui/testing';

import board from '../../boards/gm702b/board.json';
import { layoutLimit } from '../core/board.ts';
import { preview, session } from './preview.ts';

const picker = HtmlLocator.label('KiCad layout');
const status = HtmlLocator.role('status');
const accept = HtmlLocator.role('button', { name: 'Preview with gap closed' });
const cancel = HtmlLocator.role('button', { name: 'Cancel' });
const stop = HtmlLocator.role('button', { name: 'Cancel import' });

const gap = { size: 36_000, place: 'edge' };

const offer =
  'The board edge has a 0.036 mm gap. Close it with a straight line for this preview? Your file will stay unchanged.';

const cutoutOffer =
  'A cutout has a 0.05 mm gap. Close it with a straight line for this preview? Your file will stay unchanged.';

const layout = (text: string) => new File([text], 'board.kicad_pcb');
const offered = async () => Response.json(gap, { status: 409 });
const cutoutOffered = async () => Response.json({ size: 50_000, place: 'cutout' }, { status: 409 });

const opened = async () => Response.json({ ...board, repaired: gap });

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

it.effect('closes a gap only after consent, and only in the bytes that were offered', () =>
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
      expect(sent).toEqual(['/api/preview first', '/api/preview/close-gap first']);
      expect(play.root.emitted).toMatchObject([{ _tag: 'Open', board: { repaired: gap } }]);
    });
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

    answers = [offered, cutoutOffered];
    yield* play.change(picker, { files: [layout('older')] });
    yield* play.expect(status).toHaveText(offer);
    yield* play.change(picker, { files: [layout('newer')] });
    yield* play.expect(status).toHaveText(cutoutOffer);

    answers = [async () => new Response('An import is running.', { status: 429 })];
    yield* play.click(accept);
    yield* play.expect(status).toHaveText('An import is running.');
    yield* play.expect(accept).toBeAbsent();

    expect(sent).toEqual([
      '/api/preview declined',
      '/api/preview replaced',
      '/api/preview older',
      '/api/preview newer',
      '/api/preview/close-gap newer',
    ]);

    expect(play.root.emitted).toEqual([]);
  }).pipe(Effect.provide(TestHost.layer())),
);

it.effect('ignores an offer or a repaired board that arrives after cancelling', () =>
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
