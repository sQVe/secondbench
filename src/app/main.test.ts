import { afterEach, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { vi } from 'vitest';

class Root {
  readonly replaceChildren = vi.fn<(notice: { readonly textContent: string }) => void>();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('../ui/render/render.ts');
  vi.restoreAllMocks();
});

it('says so in the page when the bench cannot start', async () => {
  const root = new Root();
  const log = vi.spyOn(console, 'log').mockReturnValue();

  const broken = { Renderer: {}, openPainters: Effect.die(new Error('No painters')) };

  vi.doMock(import('../ui/render/render.ts'), () => broken as never);

  vi.stubGlobal('HTMLElement', Root);
  vi.stubGlobal('location', { search: '' });

  vi.stubGlobal('document', {
    querySelector: () => root,
    createElement: () => ({ setAttribute: vi.fn<() => void>(), textContent: '' }),
  });

  await import('./main.ts');

  await vi.waitFor(() => {
    expect(root.replaceChildren).toHaveBeenCalledWith(
      expect.objectContaining({
        textContent: 'The bench stopped because of an error. Reload the page.',
      }),
    );
  });

  const lines = log.mock.calls.flat().join(' ');

  expect(lines).toContain('No painters');
});
