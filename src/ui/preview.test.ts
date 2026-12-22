import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing';

import { layoutLimit } from '../core/board.ts';
import { preview, session } from './preview.ts';

const sized = (size: number) => {
  const file = new File(['layout'], 'board.kicad_pcb');

  Object.defineProperty(file, 'size', { value: size });

  return file;
};

it.effect('imports a layout of up to 16 MiB and refuses a larger one before uploading it', () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(preview, {});
    const picker = HtmlLocator.label('KiCad layout');
    const status = HtmlLocator.role('status');

    scene
      .mounted(session, { _tag: 'Session', signedIn: true, status: '' })
      .change(picker, { files: [sized(layoutLimit + 1)] })
      .expect(status)
      .toHaveText('Choose a non-empty layout up to 16 MiB.')
      .change(picker, { files: [sized(layoutLimit)] })
      .expect(status)
      .toHaveText('Importing layout…')
      .click(HtmlLocator.role('button', { name: 'Cancel import' }))
      .expect(status)
      .toHaveText('Import cancelled.');
  }),
);
