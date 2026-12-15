import path from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  resolve: {
    alias: {
      '@shared': path.resolve(import.meta.dirname, '../universal/src'),
    },
  },
  test: {
    environment: 'node',
    globals: true,
  },
});
