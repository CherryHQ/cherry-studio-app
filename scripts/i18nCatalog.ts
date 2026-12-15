import { type Expression, type JSXAttributeValue, parseSync, Visitor } from 'oxc-parser';

export type TranslationCatalog = Record<string, string>;

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
export const TRANSLATION_PLACEHOLDER = '[to be translated]: ';

const LINE_BREAK_RE = /\r\n|[\r\n\u2028\u2029]/;

function parseStrict(filename: string, source: string) {
  const result = parseSync(filename, source);
  if (result.errors.length > 0) {
    const details = result.errors.map((error) => error.message).join('; ');
    throw new Error(`${filename}: failed to parse: ${details}`);
  }
  return result.program;
}

export function readCatalog(text: string, filename: string): TranslationCatalog {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${filename}: expected a flat object of translation strings`);
  }

  // JSON.parse otherwise silently discards the first value of a duplicate key.
  const program = parseStrict(`${filename}.js`, `(${text})`);
  const seen = new Set<string>();
  const statement = program.body[0];
  const expression = statement?.type === 'ExpressionStatement' ? statement.expression : undefined;
  const objectExpression =
    expression?.type === 'ParenthesizedExpression' ? expression.expression : expression;
  if (objectExpression?.type === 'ObjectExpression') {
    for (const property of objectExpression.properties) {
      if (
        property.type !== 'Property' ||
        property.key.type !== 'Literal' ||
        typeof property.key.value !== 'string'
      ) {
        continue;
      }
      const key = property.key.value;
      if (seen.has(key)) throw new Error(`${filename}: duplicate key ${key}`);
      seen.add(key);
    }
  }

  for (const [key, translation] of Object.entries(value)) {
    if (typeof translation !== 'string') {
      throw new Error(`${filename}: ${key} must be a string`);
    }
  }
  return value as TranslationCatalog;
}

/** Each locale owns its plural categories; English supplies meaning, not its suffix set. */
export function expectedCatalog(base: TranslationCatalog, locale: string): TranslationCatalog {
  const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  const expected: TranslationCatalog = {};
  for (const [key, value] of Object.entries(base)) {
    const stem = key.replace(PLURAL_SUFFIX, '');
    if (stem !== key && `${stem}_other` in base) {
      for (const category of categories) {
        expected[`${stem}_${category}`] = base[`${stem}_${category}`] ?? base[`${stem}_other`];
      }
    } else {
      expected[key] = value;
    }
  }
  return expected;
}

export function sortCatalog(catalog: TranslationCatalog): TranslationCatalog {
  return Object.fromEntries(
    Object.keys(catalog)
      .sort()
      .map((key) => [key, catalog[key]]),
  );
}

export function synchronizeCatalog(
  base: TranslationCatalog,
  target: TranslationCatalog,
  locale: string,
): TranslationCatalog {
  return sortCatalog(
    Object.fromEntries(
      Object.entries(expectedCatalog(base, locale)).map(([key, source]) => [
        key,
        target[key] ??
          (key.endsWith('_other') ? target[key.replace(PLURAL_SUFFIX, '')] : undefined) ??
          `${TRANSLATION_PLACEHOLDER}${source}`,
      ]),
    ),
  );
}

export function checkCatalog(
  base: TranslationCatalog,
  target: TranslationCatalog,
  locale: string,
  protectedTerms: readonly string[] = [],
): string[] {
  const errors: string[] = [];
  const expected = expectedCatalog(base, locale);
  if (JSON.stringify(Object.keys(target)) !== JSON.stringify(Object.keys(target).sort())) {
    errors.push('keys must be sorted; run pnpm i18n:sync');
  }

  for (const [key, source] of Object.entries(expected)) {
    const translation = target[key];
    if (translation === undefined) {
      errors.push(`${key}: missing translation`);
      continue;
    }
    if (!translation.trim()) errors.push(`${key}: empty translation`);
    if (/\[to be translated\]/i.test(translation)) errors.push(`${key}: unfinished translation`);

    // Preserve separators so "to authorize" does not become the protected name "OAuth".
    const fold = (text: string) => text.toLowerCase().replace(/\s+/gu, ' ');
    for (const term of protectedTerms) {
      if (fold(source).includes(fold(term)) && !fold(translation).includes(fold(term))) {
        errors.push(`${key}: missing protected term ${term}`);
      }
    }

    for (const [name, pattern] of [
      ['interpolation', /{{[^}]+}}/g],
      ['component tag', /<\/?[\w-]+\s*\/?>/g],
      ['nested translation', /\$t\([^)]*\)/g],
    ] as const) {
      const tokens = (text: string) => JSON.stringify((text.match(pattern) ?? []).sort());
      if (tokens(source) !== tokens(translation)) errors.push(`${key}: ${name} mismatch`);
    }
  }

  for (const key of Object.keys(target)) {
    if (!(key in expected)) errors.push(`${key}: unexpected key`);
  }
  return errors;
}

/** Only literal calls and literal conditional branches are claimed as statically covered. */
export function checkSourceKeys(
  filename: string,
  text: string,
  base: TranslationCatalog,
): string[] {
  const errors: string[] = [];
  if (!/from\s+['"][^'"]*i18n/.test(text)) return errors;
  const program = parseStrict(filename, text);
  const lineOf = (offset: number) => text.slice(0, offset).split(LINE_BREAK_RE).length;
  const check = (node: Expression | JSXAttributeValue) => {
    if (node.type === 'Literal' && typeof node.value === 'string') {
      if (!(node.value in base) && !(`${node.value}_other` in base)) {
        errors.push(`${filename}:${lineOf(node.start)}: unknown translation key ${node.value}`);
      }
    } else if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
      const value = node.quasis[0]?.value.cooked ?? '';
      if (!(value in base) && !(`${value}_other` in base)) {
        errors.push(`${filename}:${lineOf(node.start)}: unknown translation key ${value}`);
      }
    } else if (node.type === 'ConditionalExpression') {
      check(node.consequent);
      check(node.alternate);
    }
  };
  new Visitor({
    CallExpression(node) {
      const isTCall =
        (node.callee.type === 'Identifier' && node.callee.name === 't') ||
        (node.callee.type === 'MemberExpression' &&
          !node.callee.computed &&
          node.callee.object.type === 'Identifier' &&
          node.callee.object.name === 'i18n' &&
          node.callee.property.type === 'Identifier' &&
          node.callee.property.name === 't');
      const firstArg = node.arguments[0];
      if (isTCall && firstArg && firstArg.type !== 'SpreadElement') {
        check(firstArg);
      }
    },
    JSXAttribute(node) {
      if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'i18nKey' || !node.value) {
        return;
      }
      if (node.value.type === 'JSXExpressionContainer') {
        if (node.value.expression.type !== 'JSXEmptyExpression') {
          check(node.value.expression);
        }
      } else {
        check(node.value);
      }
    },
  }).visit(program);
  return errors;
}
