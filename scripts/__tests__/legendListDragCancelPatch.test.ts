import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

test('pins the user-drag scroll cancellation patch in all published @legendapp/list react-native entry paths', () => {
  const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as {
    dependencies: Record<string, string>;
  };
  const { version } = JSON.parse(
    readFileSync('node_modules/@legendapp/list/package.json', 'utf8'),
  ) as { version: string };
  const patchPath = `patches/@legendapp__list@${version}.patch`;
  const patch = readFileSync(patchPath, 'utf8');
  const hash = createHash('sha256').update(patch).digest('hex');

  expect(version).toBe('3.3.3');
  expect(dependencies['@legendapp/list']).toBe('3.3.3');
  expect(readFileSync('pnpm-workspace.yaml', 'utf8')).toContain(
    `'@legendapp/list@${version}': ${patchPath}`,
  );
  expect(readFileSync('pnpm-lock.yaml', 'utf8')).toContain(
    `  '@legendapp/list@${version}': ${hash}\n`,
  );

  for (const path of [
    'react-native.mjs',
    'react-native.js',
    'react-native.web.mjs',
    'react-native.web.js',
  ]) {
    expect(patch).toContain(`+++ b/${path}`);
    const installed = readFileSync(`node_modules/@legendapp/list/${path}`, 'utf8');
    expect(installed).toContain('state.cancelImperativeScroll = () => {');
    expect(installed).toContain(
      '(_c = state.cancelImperativeScroll) == null ? void 0 : _c.call(state);',
    );
    expect(installed).not.toMatch(
      /var _a4, _b2;\s*\n\s*prepareReachedEdgeForNextUserScroll\(ctx\)/,
    );
  }
});
