// Zero-dependency port of eslint-plugin-expo's 3 active rules so Expo lint checks run natively in oxlint.
module.exports = {
  meta: { name: 'expo' },
  rules: {
    'use-dom-exports': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          noOtherExports:
            'Files with the "use dom" directive may not contain named exports or other default exports.',
          asyncDefaultExport: 'The default export must not be an async function.',
          invalidDefaultExport: 'The default export must be a function.',
          missingDefaultExport:
            'Files with the "use dom" directive must export a React component as the default export.',
        },
      },
      create(context) {
        return {
          Program(node) {
            let isDomComponent = false;
            let hasDefaultExport = false;
            for (const block of node.body) {
              if (
                block.type === 'ExpressionStatement' &&
                block.expression.type === 'Literal' &&
                block.expression.value === 'use dom'
              ) {
                isDomComponent = true;
              }
              if (!isDomComponent) continue;
              if (
                block.type === 'ExportNamedDeclaration' &&
                (!block.declaration ||
                  (block.declaration.type !== 'TSInterfaceDeclaration' &&
                    block.declaration.type !== 'TSTypeAliasDeclaration' &&
                    block.declaration.type !== 'TSModuleDeclaration'))
              ) {
                if (
                  block.specifiers.some(
                    (specifier) =>
                      specifier.type === 'ExportSpecifier' &&
                      specifier.exported.type === 'Identifier' &&
                      specifier.exported.name === 'default',
                  )
                ) {
                  if (hasDefaultExport) {
                    context.report({ node: block, messageId: 'noOtherExports' });
                    continue;
                  }
                  hasDefaultExport = true;
                  if (block.specifiers.length > 1) {
                    context.report({ node: block, messageId: 'noOtherExports' });
                  }
                } else {
                  context.report({ node: block, messageId: 'noOtherExports' });
                }
              }
              if (block.type === 'ExportDefaultDeclaration') {
                if (hasDefaultExport) {
                  context.report({ node: block, messageId: 'noOtherExports' });
                  continue;
                }
                hasDefaultExport = true;
                if (block.declaration.type === 'Identifier') continue;
                if (
                  block.declaration.type !== 'FunctionDeclaration' &&
                  block.declaration.type !== 'ArrowFunctionExpression' &&
                  block.declaration.type !== 'FunctionExpression'
                ) {
                  context.report({ node: block, messageId: 'invalidDefaultExport' });
                  continue;
                }
                if (block.declaration.async) {
                  context.report({ node: block, messageId: 'asyncDefaultExport' });
                }
              }
            }
            if (isDomComponent && !hasDefaultExport) {
              context.report({ node, messageId: 'missingDefaultExport' });
            }
          },
        };
      },
    },
    'no-env-var-destructuring': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          unexpectedDestructuring:
            'Unexpected destructuring. Cannot destructure {{value}} from process.env',
        },
      },
      create(context) {
        return {
          VariableDeclarator(node) {
            const left = node.id;
            const isDestructuring = left.type === 'ObjectPattern';
            const isProcessEnv =
              node.init?.type === 'MemberExpression' &&
              node.init.object.type === 'Identifier' &&
              node.init.object.name === 'process' &&
              node.init.property.type === 'Identifier' &&
              node.init.property.name === 'env';
            if (isDestructuring && isProcessEnv) {
              for (const property of left.properties) {
                context.report({
                  node,
                  messageId: 'unexpectedDestructuring',
                  data: {
                    value:
                      property.value?.type === 'Identifier' ? property.value.name : 'variables',
                  },
                });
              }
            }
          },
        };
      },
    },
    'no-dynamic-env-var': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          unexpectedDynamicAccess:
            'Unexpected dynamic access. Cannot dynamically access {{value}} from process.env',
        },
      },
      create(context) {
        return {
          VariableDeclarator(node) {
            const isProcessEnv =
              node.init?.type === 'MemberExpression' &&
              node.init.object.type === 'MemberExpression' &&
              node.init.object.object.type === 'Identifier' &&
              node.init.object.object.name === 'process' &&
              node.init.object.property.type === 'Identifier' &&
              node.init.object.property.name === 'env';
            if (isProcessEnv && node.init?.type === 'MemberExpression' && node.init.computed) {
              const identifierName =
                node.init.property.type === 'Identifier' ? node.init.property.name : '';
              const literalValue =
                node.init.property.type === 'Literal' ? String(node.init.property.value ?? '') : '';
              context.report({
                node,
                messageId: 'unexpectedDynamicAccess',
                data: { value: identifierName || literalValue },
              });
            }
          },
        };
      },
    },
  },
};
