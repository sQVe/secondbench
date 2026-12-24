import { format, lint, vitest } from '@sqve/stomme-style';
import { createFilter, defineConfig, resolveConfig } from 'vite-plus';

import { previewServer } from './server/preview.ts';

// Relative to the root: `**/.pi/**` would also match a whole checkout placed inside a `.pi` folder.
const generatedFiles = ['.pi/**', 'boards/*/reports/**'];

const browserCode = ['src/app/**', 'src/kit/**', 'src/ui/**'];

const nodeOnlyImports = [
  { group: ['node:*', 'node:*/**'], message: 'Browser code must not use Node built-ins.' },
  {
    group: ['**/server', '**/server/**'],
    message: 'Browser code must not import the server or its engine.',
  },
  { group: ['**/cli', '**/cli/**'], message: 'Browser code must not import the CLI.' },
];

const effectUiImports = {
  group: ['effect/ui', 'effect/ui/**', '@effect/ui-*', '@effect/ui-*/**'],
  message: 'Only src/ui, src/kit and src/app may import Effect UI.',
};

const serverOnlyCoreModules = ['faults', 'circuit', 'library', 'session', 'thermal'];

const serverOnlyCoreImports = {
  group: serverOnlyCoreModules.flatMap((module) => [
    `**/core/${module}`,
    `**/core/${module}.*`,
    `**/core/${module}/**`,
  ]),
  message: 'Browser code must not import fault state or simulation modules.',
};

const standaloneExpectRule = vitest.rules?.['vitest/no-standalone-expect'];

const effectTestBlocks = Array.isArray(standaloneExpectRule)
  ? standaloneExpectRule[1]?.additionalTestBlockFunctions
  : undefined;

if (!Array.isArray(effectTestBlocks) || effectTestBlocks.length === 0) {
  throw new Error('The stomme-style Vitest preset must configure additional test block functions.');
}

export default defineConfig({
  plugins: [
    {
      name: 'hide-generated-files',
      apply: 'serve',
      async config({ root = '.', server }, { mode }) {
        // Setting `fs.deny` replaces Vite's own list, so start from the defaults it resolves.
        const bare = { configFile: false, envDir: false, root, mode } as const;
        const defaults = await resolveConfig(bare, 'serve');

        // `fs.deny` takes only globs, so escape the root: a folder may be named `copy (2)`.
        const literalRoot = defaults.root.replaceAll(/[!()*+?@[\\\]{|}]/gu, String.raw`\$&`);
        const denied = generatedFiles.map((files) => `${literalRoot}/${files}`);
        const ignored = createFilter(generatedFiles, undefined, { resolve: defaults.root });

        return {
          server: {
            fs: { deny: [...defaults.server.fs.deny, ...denied] },
            // A null `watch` turns the watcher off. Any value returned here would turn it back on.
            ...(server?.watch === null ? {} : { watch: { ignored } }),
          },
        };
      },
    },
    {
      name: 'local-board-preview',
      configureServer(server) {
        const previews = previewServer();

        server.middlewares.use(previews.middleware);
        server.httpServer?.once('close', () => void previews.dispose());
      },
    },
  ],
  lint: {
    extends: [lint, vitest],
    ignorePatterns: ['dist/**'],
    rules: {
      'eslint/no-underscore-dangle': ['error', { allow: ['_tag'] }],
      'vitest/no-standalone-expect': [
        'error',
        {
          additionalTestBlockFunctions: [...effectTestBlocks, 'it.prop'],
        },
      ],
    },
    overrides: [
      {
        files: browserCode,
        rules: {
          'eslint/no-restricted-imports': [
            'error',
            { patterns: [...nodeOnlyImports, serverOnlyCoreImports] },
          ],
        },
      },
      {
        files: ['server/**', 'src/cli/**'],
        rules: {
          'eslint/no-restricted-imports': ['error', { patterns: [effectUiImports] }],
        },
      },
      {
        files: ['src/core/**'],
        rules: {
          'eslint/no-restricted-imports': [
            'error',
            { patterns: [...nodeOnlyImports, effectUiImports] },
          ],
        },
      },
    ],
  },
  fmt: {
    ...format,
    ignorePatterns: ['pnpm-lock.yaml', 'package.json', 'AGENTS.md', 'docs/stomme/**', 'dist/**'],
  },
  test: {
    include: ['{src,server,tests}/**/*.test.ts'],
    setupFiles: ['tests/errorEquality.ts'],
  },
});
