const pageUseEffectMessage =
  'Do not add raw useEffect in page code. Derive state during render, handle actions in event callbacks, read latest values in effects with useEffectEvent, subscribe with useSyncExternalStore, or extract a reusable hook under src/frontend/hooks (use useAsyncAction for abortable single-flight or latest-wins async actions).';

const isEffectProperty = (node, computed = false) =>
  (computed || node?.type === 'Literal' ? node?.value : node?.name) === 'useEffect';

module.exports = {
  meta: { name: 'cherry-page' },
  rules: {
    'no-use-effect': {
      meta: { schema: [] },
      create(context) {
        const { sourceCode } = context;
        const report = (node) => context.report({ node, message: pageUseEffectMessage });
        return {
          ImportDeclaration(node) {
            if (node.source.value !== 'react') return;
            for (const specifier of node.specifiers) {
              if (specifier.type === 'ImportSpecifier') {
                if (isEffectProperty(specifier.imported)) report(specifier);
                continue;
              }
              const [binding] = sourceCode.getDeclaredVariables(specifier);
              for (const { identifier } of binding?.references ?? []) {
                const access = identifier.parent;
                if (
                  access.type === 'MemberExpression' &&
                  access.object === identifier &&
                  isEffectProperty(access.property, access.computed)
                ) {
                  report(access);
                }
                const destructured =
                  access.type === 'VariableDeclarator' && access.init === identifier
                    ? access.id
                    : access.type === 'AssignmentExpression' && access.right === identifier
                      ? access.left
                      : undefined;
                if (destructured?.type !== 'ObjectPattern') continue;
                for (const property of destructured.properties) {
                  if (
                    property.type === 'Property' &&
                    isEffectProperty(property.key, property.computed)
                  ) {
                    report(property);
                  }
                }
              }
            }
          },
          ExportNamedDeclaration(node) {
            if (node.source?.value !== 'react') return;
            for (const specifier of node.specifiers) {
              if (isEffectProperty(specifier.local)) report(specifier);
            }
          },
        };
      },
    },
  },
};
