import app from './package.json' with { type: 'json' };
import tsconfig from './tsconfig.json' with { type: 'json' };

export default {
  run: {
    tasks: {
      'cached:typecheck:app': {
        command: app.scripts['typecheck:app'],
        cache: {
          // Automatic tracking misses new files discovered by native tsc.
          input: [
            { auto: true },
            ...tsconfig.include,
            '**/*.{cts,mts,js,jsx,cjs,mjs,json}',
            'pnpm-lock.yaml',
            'pnpm-workspace.yaml',
            'patches/**',
            '!**/node_modules/**',
            '!.context/**',
            '!ios/**',
            '!android/**',
          ],
          remote: false,
        },
      },
      'cached:i18n:check': {
        command: app.scripts['i18n:check'],
        cache: { remote: false },
      },
    },
  },
};
