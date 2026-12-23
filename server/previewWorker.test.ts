import { execFile } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

import { afterEach, expect, it } from '@effect/vitest';
import { vi } from 'vitest';

import { importPreview } from './previewWorker.ts';

type Callback = (error: Error, stdout: string) => void;

interface Ending {
  readonly code: string | number | null;
  readonly killed: boolean;
  readonly signal?: string | null;
}

vi.mock(import('node:child_process'), () => ({
  execFile: vi.fn<() => ChildProcess>() as unknown as typeof execFile,
}));

afterEach(() => {
  vi.resetAllMocks();
});

/** End the importer with this error, before or after the visitor leaves. */
const ending = (error: Ending, leave = false) => {
  const kill = vi.fn<() => boolean>();
  const child = { kill, once: vi.fn<() => void>(), stdin: null };
  const visitor = new AbortController();

  vi.mocked(execFile).mockReturnValueOnce(child as unknown as ChildProcess);
  const result = importPreview(Buffer.from('layout'), visitor.signal);
  const done = vi.mocked(execFile).mock.lastCall?.at(-1) as unknown as Callback;

  if (leave) {
    visitor.abort();
    expect(kill).toHaveBeenCalledWith('SIGKILL');
  }

  done(Object.assign(new Error('stopped'), error), '');

  return result;
};

const stopped = { code: null, killed: true, signal: 'SIGKILL' };
const flooded = { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true };

it('explains a layout that was stopped for its time, memory or output', async () => {
  const slow = 'This layout needs more time or memory than a preview allows.';
  const large = 'The layout exceeds the preview geometry or output limit.';

  await expect(ending(stopped)).resolves.toBe(slow);
  await expect(ending({ ...stopped, killed: false })).resolves.toBe(slow);
  await expect(ending({ code: 137, killed: false, signal: null })).resolves.toBe(slow);
  await expect(ending(flooded)).resolves.toBe(large);
});

it('blames the layout neither for a missing importer nor for a visitor who left', async () => {
  const unavailable = 'The isolated importer is unavailable.';

  await expect(ending({ code: 'ENOENT', killed: false })).rejects.toThrow(unavailable);
  await expect(ending(stopped, true)).rejects.toThrow(unavailable);
});
