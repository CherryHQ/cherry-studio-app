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
  },
};
