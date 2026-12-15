const DISABLE_DIRECTIVE_RE =
  /^\s*(?:eslint|oxlint)-disable(?:-next-line|-line)?(?:\s+([\s\S]*?))?(?:\s+--[\s\S]*)?$/;

function extractDisabledRules(commentValue) {
  const match = commentValue.match(DISABLE_DIRECTIVE_RE);
  if (!match) return undefined;
  const rawList = (match[1] ?? '').trim();
  if (!rawList) return [];
  return rawList
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

module.exports = {
  meta: { name: 'cherry' },
  rules: {
    // Require a tracked GitHub issue reference on deferred-work comment markers.
    'require-todo-issue-ref': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          missingIssue:
            '{{tag}} comments must reference a tracked GitHub issue, e.g. `{{tag}}(#123): ...`. Remove stale reminders or fix the root cause.',
        },
      },
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              const match = comment.value.match(/\b(TODO|FIXME)\b(?!\(#\d+\))/);
              if (match) {
                context.report({
                  loc: comment.loc,
                  messageId: 'missingIssue',
                  data: { tag: match[1] },
                });
              }
            }
          },
        };
      },
    },
    // Prevent inline disable comments from bypassing mandatory rules that previously ran with --no-inline-config.
    'no-disable-mandatory-rules': {
      meta: {
        type: 'problem',
        schema: [
          {
            type: 'object',
            properties: {
              rules: { type: 'array', items: { type: 'string' } },
              prefixes: { type: 'array', items: { type: 'string' } },
            },
            additionalProperties: false,
          },
        ],
        messages: {
          cannotDisable:
            'Rule "{{rule}}" cannot be suppressed via inline disable directives; fix the underlying violation or update the central lint policy.',
        },
      },
      create(context) {
        const option = context.options[0] ?? {};
        const forbiddenRules = new Set(option.rules ?? []);
        const forbiddenPrefixes = option.prefixes ?? [];

        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              const disabled = extractDisabledRules(comment.value);
              if (!disabled || disabled.length === 0) continue;
              for (const rule of disabled) {
                if (
                  forbiddenRules.has(rule) ||
                  forbiddenPrefixes.some((prefix) => rule.startsWith(prefix))
                ) {
                  context.report({
                    loc: comment.loc,
                    messageId: 'cannotDisable',
                    data: { rule },
                  });
                }
              }
            }
          },
        };
      },
    },
  },
};
