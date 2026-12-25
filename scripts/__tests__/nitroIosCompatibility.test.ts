import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const packageDirectory = dirname(require.resolve('react-native-nitro-modules/package.json'));

// Nitro 0.37.2 includes margelo/nitro#1824. Keep the Swift-visible source guard behind #1442
// after retiring the local patch; native symbol inspection and iOS 17 startup still require a build.
describe('Nitro iOS 17 exception compatibility', () => {
  test.each(['apple/core/utils/RuntimeError.hpp', 'cpp/core/core/Promise.hpp'])(
    '%s avoids the exception factory that emits iOS 18-only symbols through Swift',
    (file) => {
      const source = readFileSync(join(packageDirectory, file), 'utf8');
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

      expect(code).not.toMatch(/\bstd::make_exception_ptr\s*\(/);
    },
  );
});
