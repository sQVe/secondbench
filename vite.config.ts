import { format, lint, vitest } from '@sqve/stomme-style';
import { defineConfig } from 'vite-plus';

import { previewServer } from './server/preview.ts';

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
