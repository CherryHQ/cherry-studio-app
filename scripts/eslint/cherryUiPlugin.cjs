const path = require('node:path');

const motionTokenFile = path.resolve(__dirname, '../../packages/ui/src/motion.ts');

function propertyName(node) {
  if (node.type !== 'Property') return undefined;
  if (node.key.type === 'Literal') return node.key.value;
  if (!node.computed && node.key.type === 'Identifier') return node.key.name;
}

const springConfigKeys = new Set(['stiffness', 'damping', 'dampingRatio', 'mass']);
const animationNames = new Set(['withSpring', 'withTiming', 'withRepeat']);
const reduceMotionNames = new Set([
  'useReducedMotion',
  'useLiveReducedMotion',
  'useAmbientMotion',
  'useButtonReducedMotion',
  'ReduceMotion',
  'reducedMotion',
  'isReducedMotion',
]);

function isReduceMotionUsage(node) {
  const { parent } = node;
  if (!parent) return false;
  if (
    parent.type === 'ImportSpecifier' ||
    parent.type === 'ImportDefaultSpecifier' ||
    parent.type === 'ImportNamespaceSpecifier' ||
    parent.type === 'ArrayPattern' ||
    parent.type === 'RestElement' ||
    parent.type === 'TSPropertySignature' ||
    parent.type === 'TSTypeReference'
  ) {
    return false;
  }
  if (
    parent.type === 'Property' &&
    (parent.key === node || parent.parent?.type === 'ObjectPattern')
  ) {
    return Boolean(parent.computed && parent.key === node);
  }
  if (parent.type === 'AssignmentPattern' && parent.left === node) return false;
  if (parent.type === 'VariableDeclarator' && parent.id === node) return false;
  if (functionTypes.has(parent.type) && parent.params.includes(node)) return false;
  return true;
}

function isStaticLiteral(node) {
  return (
    node?.type === 'Literal' ||
    (node?.type === 'UnaryExpression' && node.argument?.type === 'Literal')
  );
}
const layoutProperties = new Set([
  'width',
  'height',
  'margin',
  'marginTop',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'marginHorizontal',
  'marginVertical',
  'padding',
  'paddingTop',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'paddingHorizontal',
  'paddingVertical',
  'top',
  'left',
  'right',
  'bottom',
  'gap',
  'rowGap',
  'columnGap',
]);
const functionTypes = new Set([
  'ArrowFunctionExpression',
  'FunctionExpression',
  'FunctionDeclaration',
]);
const radiusProperties = new Set([
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomLeftRadius',
  'borderBottomRightRadius',
]);

module.exports = {
  rules: {
    'no-inline-motion-config': {
      meta: {
        schema: [],
        messages: {
          hardcoded:
            "[cherry-motion] Hardcoded motion config -> Use shared tokens (spring.*, duration.*, easing.*, pressMotion) from '@cherrystudio/ui/motion' -> See DESIGN.md#motion.",
        },
      },
      create(context) {
        if (path.resolve(context.physicalFilename) === motionTokenFile) return {};
        return {
          'CallExpression[callee.type="Identifier"][callee.name=/^(withSpring|withTiming)$/]'(
            node,
          ) {
            const config = node.arguments[1];
            if (config?.type !== 'ObjectExpression') return;
            for (const property of config.properties) {
              const key = propertyName(property);
              const value = property.value;
              if (value?.type !== 'Literal') continue;
              const hardcoded =
                node.callee.name === 'withSpring'
                  ? springConfigKeys.has(key)
                  : key === 'duration' && typeof value.value === 'number' && value.value !== 0;
              if (hardcoded) context.report({ node: property, messageId: 'hardcoded' });
            }
          },
        };
      },
    },
    'require-reduce-motion': {
      meta: {
        schema: [],
        messages: {
          missing:
            "[cherry-motion] Animation file lacks Reduce Motion handling -> Use useLiveReducedMotion / useAmbientMotion from '@cherrystudio/ui/motion-preferences', ReduceMotion, or a caller-passed reducedMotion boolean -> See DESIGN.md#motion.",
        },
      },
      create(context) {
        const file = path.resolve(context.physicalFilename);
        if (file === motionTokenFile || /(?:^|[\\/])__tests__[\\/]|\.test\.tsx?$/.test(file))
          return {};

        let firstAnimation;
        let hasReduceMotion = false;
        return {
          Identifier(node) {
            if (reduceMotionNames.has(node.name) && isReduceMotionUsage(node)) {
              hasReduceMotion = true;
            }
          },
          CallExpression(node) {
            if (node.callee.type === 'Identifier' && animationNames.has(node.callee.name)) {
              firstAnimation ??= node;
            }
          },
          'Program:exit'() {
            if (firstAnimation && !hasReduceMotion) {
              context.report({ node: firstAnimation, messageId: 'missing' });
            }
          },
        };
      },
    },
    'no-layout-animated-style': {
      meta: {
        schema: [],
        messages: {
          layout:
            '[cherry-motion] Animating layout property "{{prop}}" in useAnimatedStyle triggers per-frame Yoga relayout -> Prefer transform/opacity, or DisclosureContent from \'@cherrystudio/ui/components\' for collapsible height -> See DESIGN.md#implementation-guardrails.',
        },
      },
      create(context) {
        return {
          ObjectExpression(node) {
            const callback =
              node.parent.type === 'ReturnStatement'
                ? context.sourceCode
                    .getAncestors(node)
                    .findLast((parent) => functionTypes.has(parent.type))
                : node.parent;
            if (!functionTypes.has(callback?.type)) return;
            const call = callback.parent;
            if (
              call.type !== 'CallExpression' ||
              call.callee.type !== 'Identifier' ||
              call.callee.name !== 'useAnimatedStyle' ||
              call.arguments[0] !== callback
            )
              return;

            for (const property of node.properties) {
              const prop = propertyName(property);
              if (layoutProperties.has(prop) && !isStaticLiteral(property.value)) {
                context.report({ node: property, messageId: 'layout', data: { prop } });
              }
            }
          },
        };
      },
    },
    'no-native-deps-array': {
      meta: {
        schema: [],
        messages: {
          dependencies:
            '[cherry-reanimated] Explicit dependency array is ignored on native and logs Metro warnings -> Remove the dependency array argument -> See DESIGN.md#implementation-guardrails.',
        },
      },
      create(context) {
        return {
          'CallExpression[callee.type="Identifier"][callee.name=/^useAnimated(Style|Reaction)$|^useDerivedValue$/]'(
            node,
          ) {
            const index = node.callee.name === 'useAnimatedReaction' ? 2 : 1;
            const dependencies = node.arguments[index];
            if (
              dependencies &&
              !(dependencies.type === 'Identifier' && dependencies.name === 'undefined')
            ) {
              context.report({ node: dependencies, messageId: 'dependencies' });
            }
          },
        };
      },
    },
    'no-press-in-trigger': {
      meta: {
        schema: [],
        messages: {
          pressIn:
            "[cherry-haptics] Do not trigger haptics inside onPressIn (scroll cancellation misfires) -> Trigger on commit/detent (onPress/onChange) via '@cherrystudio/ui/haptics' -> See DESIGN.md#haptics.",
        },
      },
      create(context) {
        return {
          'JSXAttribute[name.name="onPressIn"] > JSXExpressionContainer CallExpression'(node) {
            const { callee } = node;
            if (
              (callee.type === 'Identifier' && callee.name === 'triggerHaptic') ||
              (callee.type === 'MemberExpression' &&
                callee.object.type === 'Identifier' &&
                callee.object.name === 'haptics')
            ) {
              context.report({ node, messageId: 'pressIn' });
            }
          },
        };
      },
    },
    'no-numeric-border-radius': {
      meta: {
        schema: [],
        messages: {
          radius:
            '[cherry-ui] Numeric borderRadius literal -> Use Uniwind token radius classes (rounded-sm..rounded-4xl, rounded-full) or useResolveClassNames(...) for style-object APIs -> See DESIGN.md#shape-and-spacing.',
        },
      },
      create(context) {
        return {
          'ObjectExpression > Property[value.type="Literal"]'(node) {
            const { value } = node.value;
            if (
              typeof value === 'number' &&
              value !== 0 &&
              value !== 9999 &&
              radiusProperties.has(propertyName(node))
            ) {
              context.report({ node, messageId: 'radius' });
            }
          },
        };
      },
    },
    'no-numeric-font-weight': {
      meta: {
        schema: [],
        messages: {
          weight:
            '[cherry-ui] Numeric fontWeight literal -> Use Uniwind font-normal (400), font-medium (500), or font-semibold (600) -> See DESIGN.md#typography.',
        },
      },
      create(context) {
        return {
          'ObjectExpression > Property[value.type="Literal"]'(node) {
            if (propertyName(node) !== 'fontWeight') return;
            const { value } = node.value;
            if (
              (typeof value === 'number' && value >= 400 && value <= 900) ||
              (typeof value === 'string' && /^[4-9]00$/.test(value))
            ) {
              context.report({ node, messageId: 'weight' });
            }
          },
        };
      },
    },
    'no-identical-ternary-style': {
      meta: {
        schema: [],
        messages: {
          identical:
            '[cherry-ui] Identical ternary string branches -> Remove the dead branch or make the two states distinct -> See DESIGN.md#rejected.',
        },
      },
      create(context) {
        return {
          ConditionalExpression(node) {
            const { consequent, alternate } = node;
            if (
              consequent.type === 'Literal' &&
              typeof consequent.value === 'string' &&
              alternate.type === 'Literal' &&
              consequent.value === alternate.value
            ) {
              context.report({ node, messageId: 'identical' });
            }
          },
        };
      },
    },
  },
};
