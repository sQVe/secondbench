import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { expect, it } from '@effect/vitest';
import { createServer, isFileLoadingAllowed, resolveConfig } from 'vite-plus';
import { vi } from 'vitest';

const generated = ['.pi/tsconfig.json', 'boards/demo/reports/result.json'];
const project = ['src/main.ts', 'boards/demo/board.json', 'boards/demo/reports-old/deep/notes.txt'];

it.each(['plain', 'copy (2)', '(x)', '[x]', 'a{b,c}', '!a+(b)', '.pi/nested'])(
  'neither watches nor serves generated files in a checkout named %s',
  async (name) => {
    const folder = await mkdtemp(join(tmpdir(), 'secondbench-config-'));
    const root = join(folder, name);

    for (const file of [...generated, ...project]) {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await writeFile(join(root, file), '');
    }

    const server = await createServer({ configFile: 'vite.config.ts', logLevel: 'silent', root });

    try {
      const watched = () =>
        Object.entries(server.watcher.getWatched()).flatMap(([parent, names]) =>
          names.map((entry) => join(parent, entry)),
        );

      const served = (file: string) => isFileLoadingAllowed(server.config, join(root, file));

      await vi.waitFor(() => {
        expect(watched()).toEqual(expect.arrayContaining(project.map((file) => join(root, file))));
      });

      expect(watched()).not.toContain(join(root, '.pi'));
      expect(watched()).not.toContain(join(root, 'boards/demo/reports'));
      expect(project.filter(served)).toEqual(project);
      expect(generated.filter(served)).toEqual([]);
    } finally {
      await server.close();
      await rm(folder, { recursive: true });
    }
  },
);

it('leaves a disabled watcher disabled and still refuses to serve generated files', async () => {
  const inline = { configFile: 'vite.config.ts', server: { watch: null } };
  const config = await resolveConfig(inline, 'serve');

  expect(config.server.watch).toBeNull();
  expect(generated.filter((file) => isFileLoadingAllowed(config, resolve(file)))).toEqual([]);
});

it("keeps every file Vite's own defaults refuse to serve", async () => {
  const defaults = await resolveConfig({ configFile: false }, 'serve');
  const config = await resolveConfig({ configFile: 'vite.config.ts' }, 'serve');

  expect(config.server.fs.deny).toEqual(expect.arrayContaining(defaults.server.fs.deny));
});
