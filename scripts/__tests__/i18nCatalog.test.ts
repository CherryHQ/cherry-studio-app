import {
  checkCatalog,
  checkSourceKeys,
  interpolationTypes,
  readCatalog,
  sortCatalog,
  synchronizeCatalog,
} from '../i18nCatalog';

describe('translation catalog checks', () => {
  const base = { files_one: '{{count}} file', files_other: '{{count}} files', save: 'Save' };

  test('derives one public key per plural and combines the parameters of all forms', () => {
    const types = interpolationTypes({
      files_other: '{{name}} added {{count}} files',
      files_one: '{{name}} added a file for {{user}}',
      label: 'Label',
      hello: 'Hello {{name}} and {{name}}',
    });
    expect(types).toContain('"files": "count" | "name" | "user"');
    expect(types).toContain('"hello": "name";');
    expect(types).not.toMatch(/files_|label/);
    expect(interpolationTypes({ items_other: 'Several' })).toContain('"items": "count"');
  });

  test('rejects duplicate keys before JSON parsing can hide one', () => {
    expect(() => readCatalog('{"save":"Save","save":"Overwrite"}', 'en-us.json')).toThrow(
      'duplicate key save',
    );
    expect(() => readCatalog('{"save":{"label":"Save"}}', 'en-us.json')).toThrow(
      'must be a string',
    );
  });

  test('validates each language’s plural forms instead of copying English categories', () => {
    expect(checkCatalog(base, { files_other: '{{count}} 个文件', save: '保存' }, 'zh-CN')).toEqual(
      [],
    );
    const russian = sortCatalog({
      files_one: '{{count}} файл',
      files_few: '{{count}} файла',
      files_many: '{{count}} файлов',
      files_other: '{{count}} файла',
      save: 'Сохранить',
    });
    expect(checkCatalog(base, russian, 'ru-RU')).toEqual([]);
    delete russian.files_few;
    expect(checkCatalog(base, russian, 'ru-RU')).toContain('files_few: missing translation');
  });

  test('rejects incomplete values and damaged placeholders', () => {
    const source = { hint: '<link>{{name}}</link> $t(common.help)' };
    expect(checkCatalog(source, { hint: '' }, 'en-US')).toContain('hint: empty translation');
    expect(checkCatalog(source, { hint: '[to be translated]: text' }, 'en-US')).toContain(
      'hint: unfinished translation',
    );
    const errors = checkCatalog(
      source,
      { hint: '<other>{{title}}</other> $t(common.close)' },
      'en-US',
    );
    expect(errors).toContain('hint: interpolation mismatch');
    expect(errors).toContain('hint: component tag mismatch');
    expect(errors).toContain('hint: nested translation mismatch');
  });

  test('sync preserves translations, migrates a Chinese count key, and is idempotent', () => {
    const synchronized = synchronizeCatalog(
      base,
      { files: '{{count}} 个文件', old: '旧键' },
      'zh-CN',
    );
    expect(synchronized).toEqual({
      files_other: '{{count}} 个文件',
      save: '[to be translated]: Save',
    });
    expect(synchronizeCatalog(base, synchronized, 'zh-CN')).toEqual(synchronized);
  });

  test('protects protocol and product names while allowing capitalization differences', () => {
    const source = { connect: 'Connect GitHub through MCP' };
    expect(
      checkCatalog(source, { connect: '通过 MCP 连接 Github' }, 'zh-CN', ['GitHub', 'MCP']),
    ).toEqual([]);
    expect(checkCatalog(source, { connect: '连接 GitHub' }, 'zh-CN', ['MCP'])).toContain(
      'connect: missing protected term MCP',
    );
  });

  test.each(['to authorize', 'to-authorize', 'to.authorize'])(
    'does not infer OAuth from ordinary words separated in %s',
    (authorizationText) => {
      expect(
        checkCatalog(
          { hint: `Open browser ${authorizationText}` },
          { hint: '打开浏览器授权' },
          'zh-CN',
          ['OAuth'],
        ),
      ).toEqual([]);
    },
  );

  test('still rejects a dropped OAuth name and accepts it within translated text', () => {
    const source = { hint: 'Sign in with OAuth' };
    expect(checkCatalog(source, { hint: '登录' }, 'zh-CN', ['OAuth'])).toContain(
      'hint: missing protected term OAuth',
    );
    expect(checkCatalog(source, { hint: '使用OAuth登录' }, 'zh-CN', ['OAuth'])).toEqual([]);
  });

  test.each([
    "export { useTranslation } from 'react-i18next'",
    "export * from '@/frontend/i18n/resources'",
    "require('i18next')",
    "import('react-i18next')",
  ])('keeps the translation library behind the project boundary in %s', (source) => {
    expect(checkSourceKeys('src/frontend/features/example.ts', source, base)).toEqual([
      expect.stringContaining('use @/frontend/i18n'),
    ]);
  });

  test.each([
    'react-i18next',
    'i18next',
    '@/frontend/i18n/resources',
    '@/frontend/i18n/runtime',
    '@/frontend/i18n/format',
  ])('rejects the private translation entry %s in features', (source) => {
    expect(
      checkSourceKeys(
        'src/frontend/features/Example.tsx',
        `import * as library from '${source}';`,
        base,
      ),
    ).toEqual([expect.stringContaining('use @/frontend/i18n')]);
  });

  test.each([
    'new Intl.NumberFormat(language)',
    'Intl.DateTimeFormat()',
    'count.toLocaleString()',
    'date.toLocaleDateString(language)',
    'date.toLocaleTimeString()',
  ])('rejects direct UI formatting without any translation imports in %s', (code) => {
    expect(checkSourceKeys('src/frontend/features/Example.tsx', code, base)).toEqual([
      expect.stringContaining('use format from useI18n()'),
    ]);
    expect(checkSourceKeys('src/backend/example.ts', code, base)).toEqual([]);
  });

  test.each([
    'const label = `${value}%`',
    'const label = `%${value}`',
    "const label = value + ' %'",
    "const label = '%' + value",
    'const label = <Text>{value}%</Text>',
  ])('reserves percentage display for the locale formatter in %s', (code) => {
    expect(checkSourceKeys('src/frontend/Example.tsx', code, base)).toEqual([
      expect.stringContaining('format.percent'),
    ]);
    expect(checkSourceKeys('src/backend/example.ts', code, base)).toEqual([]);
  });

  test('allows numeric progress and layout dimensions, rejects doubled catalog signs', () => {
    expect(
      checkSourceKeys(
        'src/frontend/Example.tsx',
        "const width = '50%'; format.percent(value % 2)",
        base,
      ),
    ).toEqual([]);
    for (const label of ['{{percent}} %', '%{{percent}}']) {
      expect(checkCatalog({ label: '{{percent}}' }, { label }, 'tr-TR')).toEqual([
        expect.stringContaining('format.percent'),
      ]);
    }
  });

  test('permits formatting types and the app formatter in UI code', () => {
    const source = 'const numbers: Intl.NumberFormat = format.numberFormatter()';
    expect(checkSourceKeys('src/app/example.tsx', source, base)).toEqual([]);
  });

  test('source checks catch missing literal and conditional keys but accept plural stems', () => {
    const errors = checkSourceKeys(
      'example.ts',
      `
      import { useI18n } from '@/frontend/i18n';
      t('files', { count: 2 });
      t(ready ? 'save' : 'missing');
      // t('comment.only')
    `,
      base,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('unknown translation key missing');
  });
});
