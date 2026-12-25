import { execFile } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { PassThrough } from 'node:stream';

import { afterEach, expect, it } from '@effect/vitest';
import { vi } from 'vitest';

import board from '../boards/gm702b/board.json' with { type: 'json' };
import { MissingKicadError, importPreview } from './previewWorker.ts';

type Callback = (error: Error, stdout: string) => void;
type Finish = (error: null, stdout: string) => void;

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
  const slow = 'This layout needs more time than a preview allows.';
  const heavy = 'This layout was stopped, probably because it needs too much memory.';
  const large = 'The finished preview is too large to send to the browser.';

  await expect(ending(stopped)).resolves.toBe(slow);
  await expect(ending({ code: null, killed: false, signal: 'SIGTERM' })).resolves.toBe(heavy);
  await expect(ending({ code: 152, killed: false, signal: null })).resolves.toBe(slow);
  await expect(ending({ ...stopped, killed: false })).resolves.toBe(heavy);
  await expect(ending({ code: 137, killed: false, signal: null })).resolves.toBe(heavy);
  await expect(ending(flooded)).resolves.toBe(large);
});

it('names each limit of the importer in its own words', async () => {
  const limits = {
    10: 'KiCad could not read',
    11: 'closed Edge.Cuts outline',
    12: 'board outline has too many points',
    14: 'drilled holes and slots',
    15: 'too large for a preview, even without its embedded files',
    17: 'larger than 32 MiB',
    18: 'nested too deeply',
    19: 'too many entries',
    20: 'too many footprints',
    21: 'too many pads',
    22: 'too many tracks',
    23: 'too many vias',
    24: 'pad shapes',
    25: 'finished preview is too large',
    26: 'newer version of KiCad',
    139: 'KiCad could not read',
  };

  for (const [code, words] of Object.entries(limits)) {
    await expect(ending({ code: Number(code), killed: false })).resolves.toContain(words);
  }
});

it('blames the layout neither for a missing importer nor for a visitor who left', async () => {
  const unavailable = 'The isolated importer is unavailable.';

  await expect(ending({ code: 'ENOENT', killed: false })).rejects.toThrow(unavailable);
  await expect(ending(stopped, true)).rejects.toThrow(unavailable);
  await expect(ending({ code: 27, killed: false })).rejects.toBeInstanceOf(MissingKicadError);
});

it('never runs an import for a visitor who had already left', async () => {
  const kill = vi.fn<() => boolean>();
  const child = { kill, once: vi.fn<() => void>(), stdin: null };

  vi.mocked(execFile).mockReturnValueOnce(child as unknown as ChildProcess);
  const result = importPreview(Buffer.from('layout'), AbortSignal.abort());
  const done = vi.mocked(execFile).mock.lastCall?.at(-1) as unknown as Callback;

  expect(kill).toHaveBeenCalledWith('SIGKILL');
  done(Object.assign(new Error('stopped'), stopped), '');
  await expect(result).rejects.toThrow('The isolated importer is unavailable.');
});

it('keeps the reason when the importer stops reading early', async () => {
  const stdin = new PassThrough();
  const child = { kill: vi.fn<() => boolean>(), once: vi.fn<() => void>(), stdin };

  vi.mocked(execFile).mockReturnValueOnce(child as unknown as ChildProcess);
  const result = importPreview(Buffer.from('layout'), new AbortController().signal);
  const done = vi.mocked(execFile).mock.lastCall?.at(-1) as unknown as Callback;

  stdin.emit('error', new Error('write EPIPE'));
  done(Object.assign(new Error('stopped'), { code: 17, killed: false }), '');
  await expect(result).resolves.toContain('larger than 32 MiB');
  expect(child.kill).not.toHaveBeenCalled();
});

it('keeps the descriptions of the parts apart from the board', async () => {
  const parts = [{ package: 'Lab:Part', part: '{"value":"LM358"}' }];
  const child = { kill: vi.fn<() => boolean>(), once: vi.fn<() => void>(), stdin: null };

  const finish = (descriptions?: readonly unknown[]) => {
    vi.mocked(execFile).mockReturnValueOnce(child as unknown as ChildProcess);
    const result = importPreview(Buffer.from('layout'), new AbortController().signal);
    const done = vi.mocked(execFile).mock.lastCall?.at(-1) as unknown as Finish;

    done(null, JSON.stringify({ ...board, descriptions }));

    return result;
  };

  const { title } = board;
  const described = await finish(parts);
  expect(described).toMatchObject({ board: { title }, descriptions: parts });
  expect(described).not.toHaveProperty('board.descriptions');
  await expect(finish()).resolves.toMatchObject({ board: { title }, descriptions: [] });
  await expect(finish([{}])).rejects.toThrow('incomplete');
});

it('starts each import in a scope with fixed limits', async () => {
  await expect(ending({ code: 10, killed: false })).resolves.toContain('could not read');
  const [command, args, options] = vi.mocked(execFile).mock.lastCall as unknown as unknown[];

  expect(command).toBe('/usr/bin/systemd-run');

  expect(args).toEqual([
    '--user',
    '--scope',
    '--quiet',
    '--property=MemoryMax=1G',
    '--property=MemorySwapMax=0',
    '--property=TasksMax=128',
    '--property=CPUQuota=100%',
    '--property=RuntimeMaxSec=65s',
    '/bin/sh',
    expect.stringMatching(/\/boards\/tools\/import\.sh$/u),
    '-',
    'preview',
  ]);

  expect(options).toEqual({ timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 33_554_432 });
});
