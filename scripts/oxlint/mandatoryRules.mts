export const GLOBAL_MANDATORY_RULES = {
  rules: [
    'cherry/require-todo-issue-ref',
    'cherry/no-disable-mandatory-rules',
    'cherry-boundaries/no-direct-system-prompt',
    'unicorn/no-abusive-eslint-disable',
  ],
  prefixes: [],
};

export const PRODUCTION_MANDATORY_RULES = {
  rules: [
    ...GLOBAL_MANDATORY_RULES.rules,
    ...[
      'jsx-no-constructed-context-values',
      'no-unstable-nested-components',
      'static-components',
    ].flatMap((rule) => [rule, `react/${rule}`]),
    ...['no-restricted-imports', 'no-restricted-globals', 'no-restricted-properties'].flatMap(
      (rule) => [rule, `eslint/${rule}`, `@typescript-eslint/${rule}`, `typescript/${rule}`],
    ),
  ],
  prefixes: [
    'cherry-boundaries/',
    'cherry-page/',
    'cherry-ui/',
    'cherry-motion/',
    'cherry-navigation/',
    'cherry-reanimated/',
    'cherry-haptics/',
  ],
};
