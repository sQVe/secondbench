import { format, lint, react as reactLint, vitest } from '@sqve/stomme-ts-style';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite-plus';

export default defineConfig({
  lint: {
    extends: [lint, reactLint, vitest],
    plugins: ['react', 'jsx-a11y'],
    ignorePatterns: ['dist/**'],
    overrides: [
      {
        files: ['src/app/**', 'src/core/**', 'src/ui/**'],
        rules: {
          'eslint/no-restricted-imports': [
            'error',
            {
              patterns: [
                {
                  group: ['node:*', 'node:*/**'],
                  message: 'Browser code must not use Node built-ins.',
                },
                { group: ['**/server/**'], message: 'Browser code must not import the server.' },
                {
                  group: ['**/cli/**', '**/engine', '**/engine.ts', '**/engine/**'],
                  message: 'Browser code must not import Node-only modules.',
                },
              ],
            },
          ],
        },
      },
    ],
  },
  fmt: {
    ...format,
    ignorePatterns: ['pnpm-lock.yaml', 'package.json', 'AGENTS.md', 'docs/stomme/**', 'dist/**'],
  },
  plugins: [react()],
  test: {
    include: ['{src,server}/**/*.test.{ts,tsx}'],
  },
});
