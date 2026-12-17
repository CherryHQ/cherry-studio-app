const path = require('node:path');

const defaultRepoRoot = path.resolve(__dirname, '../..');

function isRepoRelativeMatch(context, resolvedPath, relativeTarget) {
  return (
    resolvedPath === path.resolve(defaultRepoRoot, relativeTarget) ||
    resolvedPath === path.resolve(context.cwd, relativeTarget)
  );
}

function propertyName(node) {
  if (node.type !== 'Property') return undefined;
  if (node.key.type === 'Literal') return node.key.value;
  if (!node.computed && node.key.type === 'Identifier') return node.key.name;
}

const springConfigKeys = new Set(['stiffness', 'damping', 'dampingRatio', 'mass']);
const animationNames = new Set(['withSpring', 'withTiming', 'withRepeat']);
const preferenceHooks = new Set([
  'useReducedMotion',
  'useLiveReducedMotion',
  'useAmbientMotion',
  'useButtonReducedMotion',
]);

function binding(sourceCode, node) {
  if (node?.type !== 'Identifier' && node?.type !== 'JSXIdentifier') return;
  for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
    const variable = scope.set.get(node.name);
    if (variable) return variable;
  }
}

function memberName(node) {
  if (node?.type !== 'MemberExpression' && node?.type !== 'JSXMemberExpression') return;
  if (!node.computed) return node.property.name;
  if (node.property.type === 'Literal') return node.property.value;
}

function importedBinding(sourceCode, node) {
  const member = node?.type === 'MemberExpression' || node?.type === 'JSXMemberExpression';
  const specifier = binding(sourceCode, member ? node.object : node)?.defs[0]?.node;
  if (specifier?.type === 'ImportNamespaceSpecifier' && member) {
    return { source: specifier.parent.source.value, name: memberName(node) };
  }
  if (specifier?.type === 'ImportSpecifier' && !member) {
    return { source: specifier.parent.source.value, name: specifier.imported.name };
  }
}

function reanimatedName(sourceCode, node) {
  const imported = importedBinding(sourceCode, node);
  if (imported?.source === 'react-native-reanimated') return imported.name;
}

function unwrap(node) {
  while (node?.type === 'TSAsExpression' || node?.type === 'TSSatisfiesExpression') {
    node = node.expression;
  }
  return node;
}

// Resolve local functions and simple const assignments without guessing at destructured values.
function localValue(sourceCode, node) {
  node = unwrap(node);
  const def = binding(sourceCode, node)?.defs[0];
  if (def?.type === 'FunctionName') return def.node;
  if (def?.parent?.kind === 'const' && def.node.id.type === 'Identifier') {
    return unwrap(def.node.init);
  }
  return node;
}

// Visit the callback's own body, leaving nested functions to their call sites.
function someInBody(sourceCode, node, matches) {
  if (!node || functionTypes.has(node.type)) return false;
  if (matches(node)) return true;
  return sourceCode.visitorKeys[node.type].some((key) => {
    const child = node[key];
    return Array.isArray(child)
      ? child.some((item) => someInBody(sourceCode, item, matches))
      : someInBody(sourceCode, child, matches);
  });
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
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'flexBasis',
  'margin',
  'marginTop',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'marginStart',
  'marginEnd',
  'marginHorizontal',
  'marginVertical',
  'padding',
  'paddingTop',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'paddingStart',
  'paddingEnd',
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
  'borderStartStartRadius',
  'borderStartEndRadius',
  'borderEndStartRadius',
  'borderEndEndRadius',
]);

function hasSystemConfig(sourceCode, call, name) {
  const config = localValue(sourceCode, call.arguments[1]);
  const value =
    name === 'withRepeat'
      ? call.arguments[4]
      : config?.properties?.find((prop) => propertyName(prop) === 'reduceMotion')?.value;
  const preference = localValue(sourceCode, value);
  return (
    memberName(preference) === 'System' &&
    (preference.object.name === 'ReduceMotion' ||
      reanimatedName(sourceCode, preference.object) === 'ReduceMotion')
  );
}

function isPreferenceRead(sourceCode, node) {
  if (node.name !== 'reducedMotion' && node.name !== 'isReducedMotion' && node.name !== 'still')
    return false;
  if (
    node.parent.type === 'MemberExpression' &&
    node.parent.property === node &&
    !node.parent.computed
  ) {
    return node.name !== 'still';
  }
  // Rotating text receives the caller's reduced-motion choice as a "still" prop.
  if (node.name === 'still' && binding(sourceCode, node)?.defs[0]?.type !== 'Parameter')
    return false;
  const value = localValue(sourceCode, node);
  if (isStaticLiteral(value) || memberName(value) === 'Never') return false;
  return sourceCode
    .getScope(node)
    .references.some((ref) => ref.identifier === node && ref.isRead());
}

function hasPreferenceScope(sourceCode, preferences, reads, node) {
  const scopes = sourceCode.getAncestors(node).filter((parent) => functionTypes.has(parent.type));
  if (!scopes.length) return preferences.has(sourceCode.ast);
  if (scopes.some((scope) => preferences.has(scope))) return true;

  // A local entry/exit worklet or child component can itself be conditionally mounted.
  const owner = scopes[0];
  const declaration = owner.parent.type === 'VariableDeclarator' ? owner.parent : owner;
  const variable = sourceCode
    .getDeclaredVariables(declaration)
    .find((v) => v.name === declaration.id?.name);
  const uses = variable?.references.filter((ref) => ref.isRead());
  return (
    uses?.length &&
    uses.every(({ identifier }) => {
      const gate = sourceCode
        .getAncestors(identifier)
        .findLast((parent) => parent.type === 'ConditionalExpression');
      return (
        gate &&
        someInBody(sourceCode, localValue(sourceCode, gate.test), (child) => reads.has(child))
      );
    })
  );
}

function isHapticTrigger(context, node) {
  const direct = importedBinding(context.sourceCode, node);
  if (direct?.source === 'expo-haptics') {
    return [
      'impactAsync',
      'selectionAsync',
      'notificationAsync',
      'performAndroidHapticsAsync',
    ].includes(direct.name);
  }
  const api = direct ?? importedBinding(context.sourceCode, node?.object);
  if (api?.name !== (direct ? 'triggerHaptic' : 'haptics')) return false;
  return (
    api.source === '@cherrystudio/ui/haptics' ||
    (api.source.startsWith('.') &&
      isRepoRelativeMatch(
        context,
        path.resolve(path.dirname(context.physicalFilename), api.source),
        'packages/ui/src/haptics',
      ))
  );
}

function isStyleContext(sourceCode, node) {
  const styleName = /(?:[sS]tyles?|[cC]lassNames?)$/;
  for (const parent of sourceCode.getAncestors(node).toReversed()) {
    if (parent.type === 'JSXAttribute') return styleName.test(parent.name.name);
    if (parent.type === 'Property' && styleName.test(propertyName(parent))) return true;
    if (parent.type === 'VariableDeclarator') {
      if (
        styleName.test(parent.id.name) ||
        styleName.test(parent.id.typeAnnotation?.typeAnnotation.typeName?.name)
      )
        return true;
      return binding(sourceCode, parent.id)?.references.some(({ identifier }) =>
        sourceCode
          .getAncestors(identifier)
          .some(
            (ancestor) => ancestor.type === 'JSXAttribute' && styleName.test(ancestor.name.name),
          ),
      );
    }
    if (
      parent.type === 'CallExpression' &&
      (['cn', 'cva', 'tv', 'useAnimatedStyle', 'useResolveClassNames'].includes(
        parent.callee.name,
      ) ||
        (parent.callee.object?.name === 'StyleSheet' && memberName(parent.callee) === 'create'))
    )
      return true;
    if (functionTypes.has(parent.type) && styleName.test(parent.id?.name)) return true;
  }
  return false;
}

function classNameVisitors(check, sourceCode) {
  const seen = new Set();
  const selector = sourceCode
    ? 'JSXAttribute[name.name=/[cC]lassName$/]'
    : 'JSXAttribute[name.name="className"]';
  const calls = sourceCode
    ? 'CallExpression[callee.name=/^(cn|useResolveClassNames)$/]'
    : 'CallExpression[callee.name="cn"]';

  function inspect(node) {
    node = unwrap(node);
    if (!node) return;
    if (sourceCode && node.type === 'Identifier') {
      const value = localValue(sourceCode, node);
      if (value !== node && !seen.has(value)) {
        seen.add(value);
        inspect(value);
      }
      return;
    }
    if (node.type === 'Literal') {
      check(node, node.value);
    } else if (node.type === 'TemplateLiteral') {
      for (const part of node.quasis) check(part, part.value.cooked);
      node.expressions.forEach(inspect);
    } else if (node.type === 'ConditionalExpression') {
      inspect(node.consequent);
      inspect(node.alternate);
    } else if (node.type === 'LogicalExpression') {
      if (node.operator !== '&&') inspect(node.left);
      inspect(node.right);
    } else if (node.type === 'ArrayExpression') {
      node.elements.forEach(inspect);
    } else if (node.type === 'ObjectExpression') {
      for (const property of node.properties) {
        if (property.computed || property.key?.type === 'Literal') inspect(property.key);
      }
    }
  }

  return {
    [selector]({ value }) {
      inspect(value?.type === 'JSXExpressionContainer' ? value.expression : value);
    },
    [calls](node) {
      node.arguments.forEach(inspect);
    },
  };
}

function noManualPressScale({ sourceCode, report }) {
  function isMember(node, name) {
    return node?.type === 'MemberExpression' && !node.computed && node.property.name === name;
  }

  function definition(identifier) {
    for (let scope = sourceCode.getScope(identifier); scope; scope = scope.upper) {
      const variable = scope.set.get(identifier.name);
      if (variable) {
        if (variable.references.some((ref) => ref.isWrite() && !ref.init)) return;
        return variable.defs[0];
      }
    }
  }

  function isNativePressable(specifier) {
    return (
      specifier?.type === 'ImportSpecifier' &&
      specifier.imported.name === 'Pressable' &&
      ['react-native', 'react-native-gesture-handler'].includes(specifier.parent.source.value)
    );
  }

  function isPressable(tag) {
    const declaration = definition(tag)?.node;
    if (isNativePressable(declaration)) return true;
    const call = declaration?.init;
    return (
      call?.type === 'CallExpression' &&
      (reanimatedName(sourceCode, call.callee) === 'createAnimatedComponent' ||
        (isMember(call.callee, 'createAnimatedComponent') &&
          call.callee.object.name === 'Animated')) &&
      call.arguments[0]?.type === 'Identifier' &&
      isNativePressable(definition(call.arguments[0])?.node)
    );
  }

  function motionName(callee) {
    // A local or imported binding takes precedence over an unbound shorthand.
    if (callee.type === 'Identifier' && !binding(sourceCode, callee)) return callee.name;
    return reanimatedName(sourceCode, callee);
  }

  function isScaleTransform(node) {
    return (
      ['scale', 'scaleX', 'scaleY'].includes(propertyName(node)) &&
      node.parent.parent.type === 'ArrayExpression' &&
      propertyName(node.parent.parent.parent) === 'transform'
    );
  }

  // Follow local constants on either side of the transform, e.g. a shorthand scale or a named style.
  function feedsScale(variable, hasScale = false, seen = new Set()) {
    if (!variable || seen.has(variable)) return false;
    seen.add(variable);
    return variable.references.some((ref) => {
      if (!ref.isRead()) return false;
      let scaled = hasScale;
      for (let node = ref.identifier.parent; node; node = node.parent) {
        if (node.type === 'Property' && !scaled) {
          if (!isScaleTransform(node)) return false;
          scaled = true;
        }
        if (node.type === 'VariableDeclarator' && node.parent.kind === 'const') {
          return feedsScale(binding(sourceCode, node.id), scaled, seen);
        }
        if (node.type === 'JSXAttribute') return scaled && node.name.name === 'style';
        if (functionTypes.has(node.type)) {
          const call = node.parent;
          return (
            scaled &&
            call.type === 'CallExpression' &&
            call.arguments[0] === node &&
            motionName(call.callee) === 'useAnimatedStyle'
          );
        }
      }
      return false;
    });
  }

  function isPressAnimation(call) {
    if (!['withTiming', 'withSpring'].includes(motionName(call.callee))) return false;
    const parent = call.parent;
    if (isScaleTransform(parent)) return true;
    let target;
    if (
      parent.type === 'CallExpression' &&
      parent.arguments[0] === call &&
      isMember(parent.callee, 'set')
    ) {
      target = parent.callee.object;
    } else if (
      parent.type === 'AssignmentExpression' &&
      parent.operator === '=' &&
      isMember(parent.left, 'value')
    ) {
      target = parent.left.object;
    }
    if (target?.type !== 'Identifier') return false;
    const variable = binding(sourceCode, target);
    // Keep standalone inline scale writes. Declared values must feed a scale transform.
    if (!variable) return /^(?:press)?scale$/i.test(target.name);
    const init = localValue(target);
    return (
      init?.type === 'CallExpression' &&
      motionName(init.callee) === 'useSharedValue' &&
      feedsScale(variable)
    );
  }

  function localValue(node) {
    if (node?.type === 'Identifier') {
      const def = definition(node);
      if (def?.type === 'FunctionName') return def.node;
      node = def?.type === 'Variable' ? def.node.init : undefined;
    }
    return node?.type === 'TSAsExpression' || node?.type === 'TSSatisfiesExpression'
      ? node.expression
      : node;
  }

  function localFunction(node) {
    let fn = localValue(node);
    if (
      fn?.type === 'CallExpression' &&
      (fn.callee.name === 'useCallback' || isMember(fn.callee, 'useCallback'))
    ) {
      fn = localValue(fn.arguments[0]);
    }
    if (functionTypes.has(fn?.type)) return fn;
  }

  function handlerAnimatesPress(handler, seen = new Set()) {
    if (seen.has(handler)) return false;
    seen.add(handler);
    const fn = localFunction(handler);
    if (fn) {
      return someInBody(
        sourceCode,
        fn.body,
        (node) =>
          node.type === 'CallExpression' &&
          (isPressAnimation(node) || handlerAnimatesPress(node.callee, seen)),
      );
    }

    // Follow just the selected property of a same-file hook's returned object.
    let call, key;
    const value = localValue(handler);
    if (value?.type === 'MemberExpression' && !value.computed) {
      key = value.property.name;
      call = localValue(value.object);
    } else if (handler.type === 'Identifier') {
      const binding = definition(handler)?.node;
      const property = binding?.id?.properties?.find((prop) => prop.value?.name === handler.name);
      if (!property) return false;
      key = propertyName(property);
      call = localValue(binding.init);
    }
    if (!key || call?.type !== 'CallExpression' || !/^use[A-Z]/.test(call.callee.name))
      return false;
    const hook = localFunction(call.callee);
    return someInBody(sourceCode, hook?.body, (node) => {
      if (node !== hook.body && node.type !== 'ReturnStatement') return false;
      const result = localValue(node.type === 'ReturnStatement' ? node.argument : node);
      const member =
        result?.type === 'ObjectExpression' &&
        result.properties.find((prop) => propertyName(prop) === key);
      return member && handlerAnimatesPress(member.value, seen);
    });
  }

  return {
    ...classNameVisitors((node, text) => {
      if (typeof text === 'string' && /(?:^|[\s:])active:!?-?scale-/.test(text)) {
        report({ node, messageId: 'manualPressScale' });
      }
    }, sourceCode),
    'JSXAttribute[name.name=/^(onPressIn|onPressOut)$/][value.type="JSXExpressionContainer"]'(
      attr,
    ) {
      const tag = attr.parent.name;
      if (
        tag.type === 'JSXIdentifier' &&
        isPressable(tag) &&
        handlerAnimatesPress(attr.value.expression)
      ) {
        report({ node: attr, messageId: 'manualPressScale' });
      }
    },
  };
}

const nativeStyleTargets = new Set([
  'Svg',
  'Line',
  'Circle',
  'Path',
  'Rect',
  'WebView',
  'LegendList',
  'FlashList',
  'KeyboardAvoidingView',
  'KeyboardAwareScrollView',
  'BlurTargetView',
  'OverKeyboardView',
  'GestureHandlerRootView',
  'ScreenContainer',
  'SearchField',
]);

function isNativeStyleProp(sourceCode, attr) {
  if (attr.type !== 'JSXAttribute' || !['style', 'contentContainerStyle'].includes(attr.name.name))
    return false;
  const tag = attr.parent.name;
  const imported = importedBinding(sourceCode, tag);
  return (
    nativeStyleTargets.has(imported?.name ?? memberName(tag) ?? tag.name) ||
    imported?.source.startsWith('@legendapp/list') ||
    imported?.source === 'react-native-svg'
  );
}

function isSharedGeometry(sourceCode, expression) {
  const variable = binding(sourceCode, expression);
  if (!variable) return false;
  // Exported dimensions can also drive geometry in a different module.
  if (variable.defs[0]?.parent?.parent?.type === 'ExportNamedDeclaration') return true;
  return variable.references.some(
    (ref) =>
      ref.isRead() &&
      sourceCode
        .getAncestors(ref.identifier)
        .some(
          (parent) =>
            parent.type === 'BinaryExpression' &&
            ['+', '-', '*', '/', '%', '<', '<=', '>', '>='].includes(parent.operator),
        ),
  );
}

function numericLiteral(node) {
  if (node?.type === 'Literal' && typeof node.value === 'number') return node.value;
  if (node?.type !== 'UnaryExpression' || typeof node.argument.value !== 'number') return;
  if (node.operator === '-') return -node.argument.value;
  if (node.operator === '+') return node.argument.value;
}

function isStaticStyleProperty(sourceCode, property) {
  const key = propertyName(property);
  const expression = unwrap(property.value);
  const value = localValue(sourceCode, expression);
  const number = numericLiteral(value);
  if (number !== undefined) {
    if (key === 'flex') return number === 1;
    if (key === 'flexGrow') return number === 0;
    if (key === 'zIndex') return Number.isInteger(number);
    if (number === 0 || isSharedGeometry(sourceCode, expression)) return false;
    if (/^(?:padding|margin|gap$|rowGap$|columnGap$)/.test(key)) return true;
    return number !== 1 && /^(?:width|height|(?:min|max)(?:Width|Height))$/.test(key);
  }
  if (key === 'borderCurve') return value?.value === 'continuous';
  if (key === 'fontVariant') {
    return (
      value?.type === 'ArrayExpression' &&
      value.elements.length === 1 &&
      unwrap(value.elements[0])?.value === 'tabular-nums'
    );
  }
  // Report a full-size pair once, and leave percentage-based sizing alone.
  return (
    key === 'height' &&
    value?.value === '100%' &&
    property.parent.properties.some(
      (p) => propertyName(p) === 'width' && localValue(sourceCode, p.value)?.value === '100%',
    )
  );
}

function noStaticInlineStyle({ sourceCode, report }) {
  const seen = new Set();

  // Follow only values that reach a style prop, never nested data such as shadowOffset.
  function inspect(expression) {
    const style = localValue(sourceCode, expression);
    if (!style || seen.has(style)) return;
    seen.add(style);
    if (style.type === 'ObjectExpression') {
      for (const property of style.properties) {
        if (property.type === 'SpreadElement') inspect(property.argument);
        else if (isStaticStyleProperty(sourceCode, property)) {
          report({
            node: property,
            messageId: 'staticStyle',
            data: { prop: propertyName(property) },
          });
        }
      }
    } else if (style.type === 'ArrayExpression') {
      style.elements.forEach(inspect);
    } else if (style.type === 'ConditionalExpression') {
      inspect(style.consequent);
      inspect(style.alternate);
    } else if (style.type === 'LogicalExpression') {
      if (style.operator !== '&&') inspect(style.left);
      inspect(style.right);
    } else if (functionTypes.has(style.type)) {
      if (style.body.type !== 'BlockStatement') {
        inspect(style.body);
        return;
      }
      someInBody(sourceCode, style.body, (node) => {
        if (node.type === 'ReturnStatement') inspect(node.argument);
        return false;
      });
    }
  }

  return {
    'JSXAttribute[name.name=/^(style|contentContainerStyle)$/]'(attr) {
      if (!isNativeStyleProp(sourceCode, attr)) inspect(attr.value?.expression);
    },
    CallExpression({ callee, arguments: args, parent }) {
      if (memberName(callee) !== 'create') return;
      const owner = importedBinding(sourceCode, callee.object);
      if ((owner?.name ?? callee.object.name) !== 'StyleSheet') return;
      const entries = localValue(sourceCode, args[0]);
      if (entries?.type !== 'ObjectExpression') return;
      const refs = binding(sourceCode, parent.id)?.references ?? [];
      for (const entry of entries.properties) {
        // A sheet can mix native-only list styles with ordinary View styles.
        const uses = refs.filter(
          (ref) => ref.isRead() && memberName(ref.identifier.parent) === propertyName(entry),
        );
        if (
          uses.length &&
          uses.every((ref) =>
            sourceCode
              .getAncestors(ref.identifier)
              .some((ancestor) => isNativeStyleProp(sourceCode, ancestor)),
          )
        )
          continue;
        inspect(entry.value);
      }
    },
  };
}

// Check what reaches the JSX surface, not objects named "style" used by formatters or APIs.
const presentationProp =
  /^(?:[a-zA-Z]+(?:Style|ClassName)|style|className|hitSlop|textZoom|entering|exiting|animatedProps)$/;
const dimensionProp =
  /^(?:size|iconSize|gap|width|height|inset|preferredWidth|(?:min|max)(?:Height|Width)|[a-zA-Z]+Inset|estimated(?:Item)?Height)$/;
function noPresentationProps({ sourceCode, report }) {
  function check(node, prop, value) {
    if (!prop) return;
    if (
      presentationProp.test(prop) ||
      (dimensionProp.test(prop) && numericLiteral(localValue(sourceCode, value)) !== undefined)
    ) {
      report({ node, messageId: 'presentation', data: { prop } });
    }
  }

  // Resolve simple local spreads without trying to infer the shape of a host callback.
  const seen = new Set();
  function spread(node) {
    const value = localValue(sourceCode, node);
    if (!value || seen.has(value)) return;
    seen.add(value);
    if (value.type === 'ObjectExpression') {
      for (const entry of value.properties) {
        if (entry.type === 'SpreadElement') spread(entry.argument);
        else check(entry, propertyName(entry), entry.value);
      }
    } else if (value.type === 'ConditionalExpression') {
      spread(value.consequent);
      spread(value.alternate);
    } else if (value.type === 'LogicalExpression') {
      if (value.operator !== '&&') spread(value.left);
      spread(value.right);
    }
  }
  return {
    JSXAttribute(node) {
      check(node, node.name.name, node.value?.expression ?? node.value);
    },
    JSXSpreadAttribute(node) {
      spread(node.argument);
    },
  };
}

module.exports = {
  rules: {
    'no-presentation-props': {
      meta: {
        schema: [],
        messages: {
          presentation:
            '[cherry-ui] Move "{{prop}}" to the owning component in packages/ui. Pass a semantic variant, a slot or a measured host constraint.',
        },
      },
      create: noPresentationProps,
    },
    'no-static-inline-style': {
      meta: {
        schema: [],
        messages: {
          staticStyle:
            '[cherry-ui] Static "{{prop}}" style -> Use a CherryUI layout or move the style into the owning component in packages/ui.',
        },
      },
      create: noStaticInlineStyle,
    },
    'no-raw-black-white': {
      meta: {
        schema: [],
        messages: {
          rawColor:
            '[cherry-ui] Raw color "{{className}}" -> Use a semantic color or constant-black / constant-white for fixed overlays.',
        },
      },
      create({ sourceCode, report }) {
        return classNameVisitors((node, text) => {
          if (typeof text !== 'string') return;
          for (const className of text.split(/\s+/)) {
            if (
              /(?:^|:)!?(?:bg|text|border|fill|stroke|ring)-(?:black|white)(?:\/\d+)?!?$/.test(
                className,
              )
            ) {
              report({ node, messageId: 'rawColor', data: { className } });
            }
          }
        }, sourceCode);
      },
    },
    'no-manual-press-scale': {
      meta: {
        schema: [],
        messages: {
          manualPressScale:
            "[cherry-motion] Avoid hand-wiring Pressable press-scale animations -> Use TactilePressable or useTactilePress from '@cherrystudio/ui/components' so press physics and hit-target stability stay consistent -> See DESIGN.md#motion.",
        },
      },
      create: noManualPressScale,
    },
    'no-inline-motion-config': {
      meta: {
        schema: [],
        messages: {
          hardcoded:
            "[cherry-motion] Hardcoded motion config -> Use shared tokens (spring.*, duration.*, easing.*, pressMotion) from '@cherrystudio/ui/motion' -> See DESIGN.md#motion.",
        },
      },
      create(context) {
        if (
          isRepoRelativeMatch(
            context,
            path.resolve(context.physicalFilename),
            'packages/ui/src/motion/tokens.ts',
          )
        )
          return {};
        const reported = new Set();
        return {
          CallExpression(node) {
            const name = reanimatedName(context.sourceCode, node.callee);
            if (name !== 'withTiming' && name !== 'withSpring') return;
            const config = localValue(context.sourceCode, node.arguments[1]);
            if (config?.type !== 'ObjectExpression') return;
            for (const property of config.properties) {
              const literal = unwrap(property.value);
              if (reported.has(property) || literal?.type !== 'Literal') continue;
              const key = propertyName(property);
              const { value } = literal;
              if (
                (name === 'withSpring' && springConfigKeys.has(key)) ||
                (key === 'duration' && typeof value === 'number' && value !== 0)
              ) {
                reported.add(property);
                context.report({ node: property, messageId: 'hardcoded' });
              }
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
            "[cherry-motion] No Reduce Motion preference handling found for this animation -> Use useLiveReducedMotion / useAmbientMotion from '@cherrystudio/ui/motion-preferences', ReduceMotion.System, or a caller-passed reducedMotion boolean -> See DESIGN.md#motion.",
        },
      },
      create(context) {
        const file = path.resolve(context.physicalFilename);
        if (
          isRepoRelativeMatch(context, file, 'packages/ui/src/motion/tokens.ts') ||
          /(?:^|[\\/])__tests__[\\/]|\.test\.tsx?$/.test(file)
        )
          return {};

        const { sourceCode } = context;
        const preferences = new Set();
        const reads = new Set();
        const firstAnimation = new Map();
        function scope(node) {
          return sourceCode.getScope(node).variableScope.block;
        }
        function recordPreference(node) {
          preferences.add(scope(node));
          reads.add(node);
        }
        return {
          Identifier(node) {
            if (isPreferenceRead(sourceCode, node)) recordPreference(node);
          },
          CallExpression(node) {
            const imported = importedBinding(sourceCode, node.callee);
            const name = imported?.name ?? node.callee.name;
            if (preferenceHooks.has(name)) recordPreference(node);
            if (imported && imported.source !== 'react-native-reanimated') return;
            if (!animationNames.has(name) || hasSystemConfig(sourceCode, node, name)) return;
            const owner = scope(node);
            if (!firstAnimation.has(owner)) firstAnimation.set(owner, node);
          },
          'Program:exit'() {
            for (const node of firstAnimation.values()) {
              if (!hasPreferenceScope(sourceCode, preferences, reads, node)) {
                context.report({ node, messageId: 'missing' });
              }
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
        const { sourceCode } = context;
        const seen = new Set();
        function inspectStyle(expression) {
          const style = localValue(sourceCode, expression);
          if (!style || seen.has(style)) return;
          seen.add(style);
          if (style.type === 'ConditionalExpression') {
            inspectStyle(style.consequent);
            inspectStyle(style.alternate);
          } else if (style.type === 'LogicalExpression') {
            inspectStyle(style.left);
            inspectStyle(style.right);
          } else if (style.type === 'ObjectExpression') {
            for (const property of style.properties) {
              if (property.type === 'SpreadElement') inspectStyle(property.argument);
              const prop = propertyName(property);
              if (
                layoutProperties.has(prop) &&
                !isStaticLiteral(localValue(sourceCode, property.value))
              ) {
                context.report({ node: property, messageId: 'layout', data: { prop } });
              }
            }
          }
        }
        return {
          CallExpression(node) {
            const imported = importedBinding(sourceCode, node.callee);
            if (imported && imported.source !== 'react-native-reanimated') return;
            if ((imported?.name ?? node.callee.name) !== 'useAnimatedStyle') return;
            const callback = localValue(sourceCode, node.arguments[0]);
            if (!functionTypes.has(callback?.type)) return;
            if (callback.body.type !== 'BlockStatement') {
              inspectStyle(callback.body);
              return;
            }
            someInBody(sourceCode, callback.body, (child) => {
              if (child.type === 'ReturnStatement') inspectStyle(child.argument);
              return false;
            });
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
          CallExpression(node) {
            const name = reanimatedName(context.sourceCode, node.callee);
            if (!['useAnimatedStyle', 'useDerivedValue', 'useAnimatedReaction'].includes(name))
              return;
            const dependencies = node.arguments[name === 'useAnimatedReaction' ? 2 : 1];
            if (
              dependencies &&
              !(dependencies.type === 'Identifier' && dependencies.name === 'undefined') &&
              !(
                name === 'useAnimatedStyle' &&
                dependencies.type === 'Literal' &&
                dependencies.value === null
              )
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
        const { sourceCode } = context;
        function triggersHaptics(expression, seen = new Set()) {
          let handler = localValue(sourceCode, expression);
          if (handler?.type === 'ConditionalExpression') {
            if (seen.has(handler)) return false;
            seen.add(handler);
            return (
              triggersHaptics(handler.consequent, seen) || triggersHaptics(handler.alternate, seen)
            );
          }
          if (
            handler?.type === 'CallExpression' &&
            (handler.callee.name === 'useCallback' || memberName(handler.callee) === 'useCallback')
          ) {
            handler = localValue(sourceCode, handler.arguments[0]);
          }
          if (isHapticTrigger(context, handler)) return true;
          const body = functionTypes.has(handler?.type) ? handler.body : handler;
          return someInBody(
            sourceCode,
            body,
            (child) => child.type === 'CallExpression' && isHapticTrigger(context, child.callee),
          );
        }
        return {
          'JSXAttribute[name.name="onPressIn"] > JSXExpressionContainer'(node) {
            if (triggersHaptics(node.expression)) context.report({ node, messageId: 'pressIn' });
          },
        };
      },
    },
    'no-input-color-overrides': {
      meta: {
        schema: [],
        messages: {
          override:
            '[cherry-ui] Remove {{prop}} from Input so CherryUI can apply platform selection and cursor colors.',
        },
      },
      create({ sourceCode, report }) {
        const colors = new Set(['selectionColor', 'cursorColor', 'selectionHandleColor']);
        function check(node, prop) {
          if (colors.has(prop)) report({ node, messageId: 'override', data: { prop } });
        }
        return {
          JSXOpeningElement({ name, attributes }) {
            const imported = importedBinding(sourceCode, name);
            if (
              imported?.name !== 'Input' ||
              ![
                '@cherrystudio/ui/components',
                '@cherrystudio/ui/shell',
                '@cherrystudio/ui',
              ].includes(imported.source)
            )
              return;

            for (const attr of attributes) {
              if (attr.type === 'JSXAttribute') {
                check(attr, attr.name.name);
              } else {
                const props = localValue(sourceCode, attr.argument);
                if (props?.type !== 'ObjectExpression') continue;
                for (const prop of props.properties) check(prop, propertyName(prop));
              }
            }
          },
        };
      },
    },
    'no-arbitrary-spacing-radius': {
      meta: {
        schema: [],
        messages: {
          arbitrary:
            '[cherry-ui] Arbitrary spacing or radius "{{className}}" -> Use the Tailwind spacing scale or radius classes from @cherrystudio/design-tokens. For page gutters and card padding, use @cherrystudio/ui/layout -> See DESIGN.md#shape-and-spacing.',
        },
      },
      create(context) {
        const arbitrary =
          /(?:^|:)!?-?(?:[pm][xytrblse]?|gap(?:-[xy])?|rounded(?:-[tb][lr]?|-[lr])?)-\[[^\]]+\]!?$/;

        function check(node, text) {
          if (typeof text !== 'string' || !text.includes('-[')) return;
          for (const className of text.split(/\s+/)) {
            if (arbitrary.test(className)) {
              context.report({ node, messageId: 'arbitrary', data: { className } });
            }
          }
        }

        return classNameVisitors(check);
      },
    },
    'no-arbitrary-pixel-size': {
      meta: {
        schema: [],
        messages: {
          arbitrarySize:
            '[cherry-ui] Arbitrary size "{{className}}" -> Use the Tailwind spacing scale or CONTENT_WIDTH_CLASSES from @cherrystudio/ui/layout.',
        },
      },
      create({ sourceCode, report }) {
        const size = /(?:^|:)!?-?(?:(?:min|max)-)?(?:w|h|size)-\[([^\]]+)\]!?$/;
        return classNameVisitors((node, text) => {
          if (typeof text !== 'string' || !text.includes('-[')) return;
          for (const className of text.split(/\s+/)) {
            const value = size.exec(className)?.[1];
            if (!value) continue;
            if (/\d(?:%|vw|vh)/i.test(value) && !/\d(?:px|rem|em)/i.test(value)) continue;
            report({ node, messageId: 'arbitrarySize', data: { className } });
          }
        }, sourceCode);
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
          'ObjectExpression > Property'(node) {
            if (!radiusProperties.has(propertyName(node))) return;
            const radius = localValue(context.sourceCode, node.value);
            const values =
              radius?.type === 'ConditionalExpression'
                ? [radius.consequent, radius.alternate]
                : [radius];
            const hardcoded = values.some((branch) => {
              const value = numericLiteral(localValue(context.sourceCode, branch));
              return value !== undefined && value !== 0 && value !== 9999;
            });
            if (hardcoded && isStyleContext(context.sourceCode, node)) {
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
          'ObjectExpression > Property'(node) {
            if (propertyName(node) !== 'fontWeight') return;
            const weight = unwrap(node.value);
            if (weight.type !== 'Literal') return;
            const value = Number(weight.value);
            if (value >= 100 && value <= 900 && isStyleContext(context.sourceCode, node)) {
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
              consequent.value === alternate.value &&
              isStyleContext(context.sourceCode, node)
            ) {
              context.report({ node, messageId: 'identical' });
            }
          },
        };
      },
    },
    'no-square-press-background': {
      meta: {
        schema: [],
        messages: {
          square:
            '[cherry-ui] Pressed background "{{token}}" must not use square corners -> Apply a non-zero concentric rounded-* class covering all four corners (or pressSurface from packages/ui/src/utils/press-surface.ts) -> See DESIGN.md#shape-and-spacing.',
        },
      },
      create(context) {
        const { sourceCode } = context;
        const activeBgToken = /(?:^|:)active:bg-/;
        const bgToken = /(?:^|:)bg-/;
        const radiusExpr =
          /^(?:active:)?rounded(?:-(t|b|l|r|s|e|tl|tr|bl|br|ss|se|es|ee))?(?:-([a-z0-9[\].%-]+))?$/;
        const zeroRadiusValue = /^(?:none|\[0(?:\.0+)?(?:[a-z%]+)?\])$/;
        const pressSurfaceRadiusProps = new Set(['itemRadiusClassName', 'outerRadiusClassName']);
        const cornerGroups = {
          all: ['tl', 'tr', 'bl', 'br'],
          t: ['tl', 'tr'],
          b: ['bl', 'br'],
          l: ['tl', 'bl'],
          r: ['tr', 'br'],
          s: ['tl', 'bl'],
          e: ['tr', 'br'],
          tl: ['tl'],
          tr: ['tr'],
          bl: ['bl'],
          br: ['br'],
          ss: ['tl'],
          se: ['tr'],
          es: ['bl'],
          ee: ['br'],
        };

        function evalPressedCond(node) {
          node = unwrap(node);
          if (!node) return { value: 'unknown', mentionsPressed: false };
          if (node.type === 'Literal' && typeof node.value === 'boolean') {
            return { value: node.value ? 'true' : 'false', mentionsPressed: false };
          }
          if (node.type === 'Identifier') {
            return node.name === 'pressed'
              ? { value: 'true', mentionsPressed: true }
              : { value: 'unknown', mentionsPressed: false };
          }
          if (node.type === 'MemberExpression') {
            return memberName(node) === 'pressed'
              ? { value: 'true', mentionsPressed: true }
              : { value: 'unknown', mentionsPressed: false };
          }
          if (node.type === 'UnaryExpression' && node.operator === '!') {
            const inner = evalPressedCond(node.argument);
            return {
              value:
                inner.value === 'true' ? 'false' : inner.value === 'false' ? 'true' : 'unknown',
              mentionsPressed: inner.mentionsPressed,
            };
          }
          if (node.type === 'LogicalExpression') {
            const left = evalPressedCond(node.left);
            const right = evalPressedCond(node.right);
            const mentionsPressed = left.mentionsPressed || right.mentionsPressed;
            if (node.operator === '&&') {
              if (left.value === 'false' || right.value === 'false') {
                return { value: 'false', mentionsPressed };
              }
              if (left.value === 'true' && right.value === 'true') {
                return { value: 'true', mentionsPressed };
              }
              return { value: 'unknown', mentionsPressed };
            }
            if (node.operator === '||') {
              if (left.value === 'true' || right.value === 'true') {
                return { value: 'true', mentionsPressed };
              }
              if (left.value === 'false' && right.value === 'false') {
                return { value: 'false', mentionsPressed };
              }
              return { value: 'unknown', mentionsPressed };
            }
          }
          if (node.type === 'BinaryExpression') {
            const left = evalPressedCond(node.left);
            const right = evalPressedCond(node.right);
            const mentionsPressed = left.mentionsPressed || right.mentionsPressed;
            if (
              (node.operator === '===' || node.operator === '==') &&
              (left.value === 'false' || right.value === 'false') &&
              mentionsPressed
            ) {
              return {
                value: left.value === 'true' || right.value === 'true' ? 'false' : 'unknown',
                mentionsPressed,
              };
            }
            if (
              (node.operator === '!==' || node.operator === '!=') &&
              (left.value === 'true' || right.value === 'true') &&
              mentionsPressed
            ) {
              return {
                value: left.value === 'true' && right.value === 'true' ? 'false' : 'unknown',
                mentionsPressed,
              };
            }
            return { value: 'unknown', mentionsPressed };
          }
          return { value: 'unknown', mentionsPressed: false };
        }

        function hasFullRoundedCorners(radiusTokens) {
          const corners = { tl: false, tr: false, bl: false, br: false };
          const applyToken = (token) => {
            const match = radiusExpr.exec(token);
            if (!match) return;
            const side = match[1] ?? 'all';
            const value = match[2];
            const isZero = value !== undefined && zeroRadiusValue.test(value);
            for (const corner of cornerGroups[side]) {
              corners[corner] = !isZero;
            }
          };
          for (const token of radiusTokens) {
            if (!token.startsWith('active:')) applyToken(token);
          }
          for (const token of radiusTokens) {
            if (token.startsWith('active:')) applyToken(token);
          }
          return corners.tl && corners.tr && corners.bl && corners.br;
        }

        function splitTokens(text) {
          return typeof text === 'string' ? text.split(/\s+/).filter(Boolean) : [];
        }

        function extractRadiusTokens(tokens) {
          return tokens.filter((token) => radiusExpr.test(token));
        }

        function findPressedToken(tokens, insidePressed) {
          return tokens.find((token) =>
            insidePressed
              ? bgToken.test(token) || activeBgToken.test(token)
              : activeBgToken.test(token),
          );
        }

        function condKey(node) {
          node = unwrap(node);
          if (!node) return undefined;
          let negated = false;
          while (node.type === 'UnaryExpression' && node.operator === '!') {
            negated = !negated;
            node = unwrap(node.argument);
            if (!node) return undefined;
          }
          return { key: sourceCode.getText(node), expected: !negated };
        }

        function mergeAssumptions(left, right) {
          if (!left) return right;
          if (!right) return left;
          const merged = { ...left };
          for (const [key, value] of Object.entries(right)) {
            if (key in merged && merged[key] !== value) return null;
            merged[key] = value;
          }
          return merged;
        }

        function withAssumption(branches, assumption) {
          if (!assumption) return branches;
          const out = [];
          for (const branch of branches) {
            const merged = mergeAssumptions(branch.assumptions, assumption);
            if (merged !== null) out.push({ ...branch, assumptions: merged });
          }
          return out;
        }

        function isInert(branches) {
          return branches.every((branch) => branch.radiusTokens.length === 0 && !branch.pressedBg);
        }

        function dedupeBranches(branches) {
          const seen = new Set();
          const out = [];
          for (const branch of branches) {
            const assumptionKey = branch.assumptions
              ? Object.entries(branch.assumptions)
                  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                  .map(([k, v]) => `${k}=${v ? 1 : 0}`)
                  .join('&')
              : '';
            const key = `${branch.pressedBg ? '1' : '0'}|${branch.radiusTokens.join(' ')}|${assumptionKey}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(branch);
            if (out.length >= 64) break;
          }
          return out;
        }

        function combineBranches(listOfBranchSets) {
          let results = [{ radiusTokens: [], pressedBg: undefined, assumptions: undefined }];
          for (const branchSet of listOfBranchSets) {
            const next = [];
            for (const base of results) {
              for (const branch of branchSet) {
                const assumptions = mergeAssumptions(base.assumptions, branch.assumptions);
                if (assumptions === null) continue;
                next.push({
                  radiusTokens: [...base.radiusTokens, ...branch.radiusTokens],
                  pressedBg: base.pressedBg ?? branch.pressedBg,
                  assumptions,
                });
              }
            }
            results = dedupeBranches(next);
          }
          return results;
        }

        const emptyBranch = [{ radiusTokens: [], pressedBg: undefined, assumptions: undefined }];

        function evaluate(node, seen = new Set(), insidePressed = false, objectValues = false) {
          node = unwrap(node);
          if (!node) return emptyBranch;

          if (node.type === 'Literal') {
            const tokens = splitTokens(node.value);
            return [
              {
                radiusTokens: extractRadiusTokens(tokens),
                pressedBg: findPressedToken(tokens, insidePressed),
                assumptions: undefined,
              },
            ];
          }

          if (node.type === 'TemplateLiteral') {
            const parts = [];
            for (let i = 0; i < node.quasis.length; i += 1) {
              const tokens = splitTokens(node.quasis[i].value.cooked ?? '');
              parts.push([
                {
                  radiusTokens: extractRadiusTokens(tokens),
                  pressedBg: findPressedToken(tokens, insidePressed),
                  assumptions: undefined,
                },
              ]);
              if (i < node.expressions.length) {
                parts.push(evaluate(node.expressions[i], seen, insidePressed));
              }
            }
            return combineBranches(parts);
          }

          if (node.type === 'ConditionalExpression') {
            const cond = evalPressedCond(node.test);
            if (cond.value === 'true') return evaluate(node.consequent, seen, true);
            if (cond.value === 'false') return evaluate(node.alternate, seen, true);
            const consequent = evaluate(
              node.consequent,
              seen,
              cond.mentionsPressed ? true : insidePressed,
            );
            const alternate = evaluate(node.alternate, seen, insidePressed);
            if (isInert(consequent) && isInert(alternate)) return emptyBranch;
            const keyInfo = condKey(node.test);
            return dedupeBranches([
              ...withAssumption(
                consequent,
                keyInfo ? { [keyInfo.key]: keyInfo.expected } : undefined,
              ),
              ...withAssumption(
                alternate,
                keyInfo ? { [keyInfo.key]: !keyInfo.expected } : undefined,
              ),
            ]);
          }

          if (node.type === 'LogicalExpression') {
            if (node.operator === '&&') {
              const cond = evalPressedCond(node.left);
              if (cond.value === 'false') return emptyBranch;
              if (cond.value === 'true') return evaluate(node.right, seen, true);
              const right = evaluate(node.right, seen, cond.mentionsPressed ? true : insidePressed);
              if (isInert(right)) return emptyBranch;
              const keyInfo = condKey(node.left);
              return dedupeBranches([
                ...withAssumption(
                  emptyBranch,
                  keyInfo ? { [keyInfo.key]: !keyInfo.expected } : undefined,
                ),
                ...withAssumption(right, keyInfo ? { [keyInfo.key]: keyInfo.expected } : undefined),
              ]);
            }
            return dedupeBranches([
              ...evaluate(node.left, seen, insidePressed),
              ...evaluate(node.right, seen, insidePressed),
            ]);
          }

          if (node.type === 'ArrayExpression') {
            return combineBranches(node.elements.map((el) => evaluate(el, seen, insidePressed)));
          }

          if (node.type === 'CallExpression' && node.callee.name === 'cn') {
            return combineBranches(node.arguments.map((arg) => evaluate(arg, seen, insidePressed)));
          }

          if (node.type === 'ObjectExpression') {
            if (objectValues) {
              const branches = [];
              for (const prop of node.properties) {
                if (prop.type === 'Property') {
                  branches.push(...evaluate(prop.value, seen, insidePressed));
                }
              }
              return branches.length > 0 ? dedupeBranches(branches) : emptyBranch;
            }
            const parts = [];
            for (const prop of node.properties) {
              if (prop.type !== 'Property') continue;
              const cond = evalPressedCond(prop.value);
              if (cond.value === 'false') continue;
              const propPressed = insidePressed || cond.mentionsPressed;
              let keyBranches;
              if (prop.computed || prop.key?.type === 'Literal') {
                keyBranches = evaluate(prop.key, seen, propPressed);
              } else if (prop.key?.type === 'Identifier') {
                const tokens = [prop.key.name];
                keyBranches = [
                  {
                    radiusTokens: extractRadiusTokens(tokens),
                    pressedBg: findPressedToken(tokens, propPressed),
                    assumptions: undefined,
                  },
                ];
              } else {
                continue;
              }
              if (isInert(keyBranches)) continue;
              if (cond.value === 'true') {
                parts.push(keyBranches);
              } else {
                const keyInfo = condKey(prop.value);
                parts.push(
                  dedupeBranches([
                    ...withAssumption(
                      emptyBranch,
                      keyInfo ? { [keyInfo.key]: !keyInfo.expected } : undefined,
                    ),
                    ...withAssumption(
                      keyBranches,
                      keyInfo ? { [keyInfo.key]: keyInfo.expected } : undefined,
                    ),
                  ]),
                );
              }
            }
            return combineBranches(parts);
          }

          if (node.type === 'Identifier') {
            const resolved = localValue(sourceCode, node);
            if (resolved && resolved !== node && !seen.has(resolved)) {
              const nextSeen = new Set(seen);
              nextSeen.add(resolved);
              return evaluate(resolved, nextSeen, insidePressed, objectValues);
            }
            return emptyBranch;
          }

          if (node.type === 'MemberExpression') {
            const prop = memberName(node);
            if (pressSurfaceRadiusProps.has(prop)) {
              return [
                { radiusTokens: ['rounded-lg'], pressedBg: undefined, assumptions: undefined },
              ];
            }
            const target = localValue(sourceCode, node.object);
            if (target?.type === 'ObjectExpression' && !seen.has(target)) {
              const nextSeen = new Set(seen);
              nextSeen.add(target);
              if (prop !== undefined) {
                const match = target.properties.find((entry) => propertyName(entry) === prop);
                if (match?.type === 'Property') {
                  return evaluate(match.value, nextSeen, insidePressed);
                }
              } else {
                return evaluate(target, nextSeen, insidePressed, true);
              }
            }
            return emptyBranch;
          }

          return emptyBranch;
        }

        return {
          'JSXAttribute[name.name="className"]'(node) {
            const expr =
              node.value?.type === 'JSXExpressionContainer' ? node.value.expression : node.value;
            for (const branch of evaluate(expr)) {
              if (branch.pressedBg && !hasFullRoundedCorners(branch.radiusTokens)) {
                context.report({ node, messageId: 'square', data: { token: branch.pressedBg } });
                return;
              }
            }
          },
        };
      },
    },
  },
};
