import fs from 'node:fs';
import path from 'node:path';

test('native clipboard and permission commands stay behind their frontend owners', () => {
  const root = path.resolve(__dirname, '../..');
  const offenders = fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => {
    if (!/\.tsx?$/.test(file) || file.includes('__tests__') || file.includes('.test.'))
      return false;
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    if (file !== 'hooks/useClipboard.ts' && /from ['"]expo-clipboard['"]/.test(source)) return true;
    if (
      /^(features|components|appShell)\//.test(file) &&
      /useBackendModule\(['"]permissions['"]\)/.test(source)
    )
      return true;
    return false;
  });
  expect(offenders).toEqual([]);
});
