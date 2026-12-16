import { defineConfig } from 'oxlint';

import base from './oxlint.config.mts';

export default defineConfig({
  options: { typeAware: true },
  plugins: ['typescript'],
  categories: { correctness: 'off' },
  ignorePatterns: [...(base.ignorePatterns ?? []), '**/__tests__/**', '**/*.test.*', '**/*.spec.*'],
  rules: {
    'typescript/no-floating-promises': 'error',
  },
  overrides: [
    {
      files: [
        'src/backend/services/{file,ssh}/**',
        'src/frontend/features/settings/provider/**',
        'src/shared/**',
        'packages/ai-runtime/src/**',
        'packages/*-webview/src/**',
        'scripts/**',
      ],
      rules: {
        'typescript/await-thenable': 'error',
        'typescript/no-misused-promises': 'error',
      },
    },
  ],
});
