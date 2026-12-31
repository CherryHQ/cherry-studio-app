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
  'display',
  'position',
  'flex',
  'flexGrow',
  'flexShrink',
]);
const keyboardLayoutSignals = new Set([
  'keyboardHeight',
  'keyboardProgress',
  'dockLift',
  'bottomClearance',
  'bottomY',
  'maxY',
  'drawerProgress',
  'liveDockHeight',
  'sheetOffset',
]);
function staticLiteralValue(node) {
  if (node?.type === 'Literal') return node.value;
  if (node?.type === 'UnaryExpression' && node.argument?.type === 'Literal') {
    if (node.operator === '-') return -node.argument.value;
    if (node.operator === '+') return +node.argument.value;
    if (node.operator === '!') return !node.argument.value;
  }
}
function staticLayoutMap(sourceCode, objectNode) {
  const map = new Map();
  if (objectNode?.type !== 'ObjectExpression') return map;
  for (const property of objectNode.properties) {
    if (property.type !== 'Property') continue;
    const prop = propertyName(property);
    const val = localValue(sourceCode, property.value);
    if (layoutProperties.has(prop) && isStaticLiteral(val)) {
      map.set(prop, staticLiteralValue(val));
    }
  }
  return map;
}
function visitAnimatedStyleLayoutProperties(sourceCode, node, seen, onMatch, getContext) {
  const imported = importedBinding(sourceCode, node.callee);
  if (imported && imported.source !== 'react-native-reanimated') return;
  if ((imported?.name ?? node.callee.name) !== 'useAnimatedStyle') return;
  const callback = localValue(sourceCode, node.arguments[0]);
  if (!functionTypes.has(callback?.type)) return;
  const ctx = getContext ? getContext(callback.body) : true;
  if (!ctx) return;
  function inspectObject(style, sameStaticKeys, forceDynamic, reportedProps) {
    for (const property of style.properties) {
      if (property.type === 'SpreadElement') {
        inspectStyle(property.argument, sameStaticKeys, forceDynamic, reportedProps);
        continue;
      }
      const prop = propertyName(property);
      if (!layoutProperties.has(prop)) continue;
      const val = localValue(sourceCode, property.value);
      const isSameAcrossBranches = sameStaticKeys?.has(prop) && isStaticLiteral(val);
      if ((forceDynamic && !isSameAcrossBranches) || !isStaticLiteral(val)) {
        if (reportedProps?.has(prop)) continue;
        reportedProps?.add(prop);
        onMatch(property, prop, ctx);
      }
    }
  }
  function inspectStyle(
    expression,
    sameStaticKeys = null,
    forceDynamic = false,
    reportedProps = null,
  ) {
    const style = localValue(sourceCode, expression);
    if (!style) return;
    const visitKey = forceDynamic ? `${style.start}:${style.end}:d` : style;
    if (seen.has(visitKey)) return;
    seen.add(visitKey);
    if (style.type === 'ConditionalExpression') {
      const dynamicTest = !isStaticLiteral(localValue(sourceCode, style.test));
      if (dynamicTest) {
        const leftObj = localValue(sourceCode, style.consequent);
        const rightObj = localValue(sourceCode, style.alternate);
        const shared = new Set();
        if (leftObj?.type === 'ObjectExpression' && rightObj?.type === 'ObjectExpression') {
          const leftMap = staticLayoutMap(sourceCode, leftObj);
          const rightMap = staticLayoutMap(sourceCode, rightObj);
          for (const [prop, val] of leftMap) {
            if (rightMap.has(prop) && Object.is(rightMap.get(prop), val)) {
              shared.add(prop);
            }
          }
        }
        const branchReported = reportedProps ?? new Set();
        inspectStyle(style.consequent, shared, true, branchReported);
        inspectStyle(style.alternate, shared, true, branchReported);
      } else {
        inspectStyle(style.consequent, sameStaticKeys, forceDynamic, reportedProps);
        inspectStyle(style.alternate, sameStaticKeys, forceDynamic, reportedProps);
      }
    } else if (style.type === 'LogicalExpression') {
      const dynamicBranch = !isStaticLiteral(localValue(sourceCode, style.left));
      inspectStyle(style.left, sameStaticKeys, forceDynamic, reportedProps);
      inspectStyle(
        style.right,
        dynamicBranch ? new Set() : sameStaticKeys,
        forceDynamic || dynamicBranch,
        reportedProps,
      );
    } else if (style.type === 'ObjectExpression') {
      inspectObject(style, sameStaticKeys, forceDynamic, reportedProps);
    }
  }
  if (callback.body.type !== 'BlockStatement') {
    inspectStyle(callback.body);
    return;
  }
  someInBody(sourceCode, callback.body, (child) => {
    if (child.type === 'ReturnStatement') inspectStyle(child.argument);
    return false;
  });
}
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
  /^(?:[a-zA-Z]+(?:Style|ClassName)|style|className|hitSlop|textZoom|entering|exiting|animatedProps|backgroundColor|borderColor|textColor|iconColor|fillColor|strokeColor)$/;
const dimensionProp =
  /^(?:size|iconSize|gap|width|height|padding|margin|radius|borderRadius|borderWidth|fontSize|lineHeight|inset|preferredWidth|(?:padding|margin)(?:Horizontal|Vertical|Top|Bottom|Left|Right|Start|End)|(?:min|max)(?:Height|Width)|[a-zA-Z]+Inset|estimated(?:Item)?Height)$/;
const rawColorProp = /^(?:color|tintColor|fill|stroke)$/;
const cssColorLiteral = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|color-mix)\(/i;
const cssNamedColors = new Set([
  'aliceblue',
  'antiquewhite',
  'aqua',
  'aquamarine',
  'azure',
  'beige',
  'bisque',
  'black',
  'blanchedalmond',
  'blue',
  'blueviolet',
  'brown',
  'burlywood',
  'cadetblue',
  'chartreuse',
  'chocolate',
  'coral',
  'cornflowerblue',
  'cornsilk',
  'crimson',
  'cyan',
  'darkblue',
  'darkcyan',
  'darkgoldenrod',
  'darkgray',
  'darkgreen',
  'darkgrey',
  'darkkhaki',
  'darkmagenta',
  'darkolivegreen',
  'darkorange',
  'darkorchid',
  'darkred',
  'darksalmon',
  'darkseagreen',
  'darkslateblue',
  'darkslategray',
  'darkslategrey',
  'darkturquoise',
  'darkviolet',
  'deeppink',
  'deepskyblue',
  'dimgray',
  'dimgrey',
  'dodgerblue',
  'firebrick',
  'floralwhite',
  'forestgreen',
  'fuchsia',
  'gainsboro',
  'ghostwhite',
  'gold',
  'goldenrod',
  'gray',
  'green',
  'greenyellow',
  'grey',
  'honeydew',
  'hotpink',
  'indianred',
  'indigo',
  'ivory',
  'khaki',
  'lavender',
  'lavenderblush',
  'lawngreen',
  'lemonchiffon',
  'lightblue',
  'lightcoral',
  'lightcyan',
  'lightgoldenrodyellow',
  'lightgray',
  'lightgreen',
  'lightgrey',
  'lightpink',
  'lightsalmon',
  'lightseagreen',
  'lightskyblue',
  'lightslategray',
  'lightslategrey',
  'lightsteelblue',
  'lightyellow',
  'lime',
  'limegreen',
  'linen',
  'magenta',
  'maroon',
  'mediumaquamarine',
  'mediumblue',
  'mediumorchid',
  'mediumpurple',
  'mediumseagreen',
  'mediumslateblue',
  'mediumspringgreen',
  'mediumturquoise',
  'mediumvioletred',
  'midnightblue',
  'mintcream',
  'mistyrose',
  'moccasin',
  'navajowhite',
  'navy',
  'oldlace',
  'olive',
  'olivedrab',
  'orange',
  'orangered',
  'orchid',
  'palegoldenrod',
  'palegreen',
  'paleturquoise',
  'palevioletred',
  'papayawhip',
  'peachpuff',
  'peru',
  'pink',
  'plum',
  'powderblue',
  'purple',
  'rebeccapurple',
  'red',
  'rosybrown',
  'royalblue',
  'saddlebrown',
  'salmon',
  'sandybrown',
  'seagreen',
  'seashell',
  'sienna',
  'silver',
  'skyblue',
  'slateblue',
  'slategray',
  'slategrey',
  'snow',
  'springgreen',
  'steelblue',
  'tan',
  'teal',
  'thistle',
  'tomato',
  'transparent',
  'turquoise',
  'violet',
  'wheat',
  'white',
  'whitesmoke',
  'yellow',
  'yellowgreen',
]);
function resolveStaticValues(sourceCode, node, seen = new Set(), out = []) {
  const current = unwrap(node);
  if (!current || seen.has(current)) return out;
  seen.add(current);
  if (current.type === 'Identifier' || current.type === 'JSXIdentifier') {
    const resolved = localValue(sourceCode, current);
    if (resolved && resolved !== current && !seen.has(resolved)) {
      return resolveStaticValues(sourceCode, resolved, seen, out);
    }
    out.push(current);
    return out;
  }
  if (current.type === 'ConditionalExpression') {
    resolveStaticValues(sourceCode, current.consequent, seen, out);
    resolveStaticValues(sourceCode, current.alternate, seen, out);
    return out;
  }
  if (current.type === 'LogicalExpression') {
    if (current.operator !== '&&') resolveStaticValues(sourceCode, current.left, seen, out);
    resolveStaticValues(sourceCode, current.right, seen, out);
    return out;
  }
  out.push(current);
  return out;
}
function isRawColorString(text) {
  if (typeof text !== 'string') return false;
  return cssColorLiteral.test(text) || cssNamedColors.has(text.trim().toLowerCase());
}
function staticColorLiteral(sourceCode, node) {
  for (const value of resolveStaticValues(sourceCode, node)) {
    if (value?.type === 'Literal' && isRawColorString(value.value)) {
      return true;
    }
    if (value?.type === 'TemplateLiteral' && value.expressions.length === 0) {
      if (isRawColorString(value.quasis[0]?.value.cooked)) return true;
    }
  }
  return false;
}
function staticNumericLiteral(sourceCode, node) {
  const values = resolveStaticValues(sourceCode, node);
  if (values.length === 0) return false;
  if (values.every((value) => numericLiteral(value) !== undefined)) return true;
  return values.some((value) => {
    const num = numericLiteral(value);
    return num !== undefined && num !== 0;
  });
}
function noPresentationProps({ sourceCode, report }) {
  function check(node, prop, value) {
    if (!prop) return;
    if (
      presentationProp.test(prop) ||
      (dimensionProp.test(prop) && staticNumericLiteral(sourceCode, value)) ||
      (rawColorProp.test(prop) && staticColorLiteral(sourceCode, value))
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

const tailwindRadiusExpr =
  /^((?:(?:ios|android|web|native|dark|light|active):)*)!?rounded(?:-(t|b|l|r|s|e|tl|tr|bl|br|ss|se|es|ee))?(?:-([a-z0-9[\].%-]+))?!?$/;
const zeroRadiusValue = /^(?:none|\[0(?:\.0+)?(?:[a-z%]+)?\])$/;
const tailwindCornerGroups = {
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
const pressSurfaceRadiusTokens = {
  menu: { itemRadiusClassName: 'rounded-2xl', outerRadiusClassName: 'rounded-4xl' },
  panel: { itemRadiusClassName: 'rounded-xl', outerRadiusClassName: 'rounded-3xl' },
  card: { itemRadiusClassName: 'rounded-lg', outerRadiusClassName: 'rounded-2xl' },
  list: { itemRadiusClassName: 'rounded-xl' },
};
const pressSurfaceRadiusProps = new Set(['itemRadiusClassName', 'outerRadiusClassName']);

function parseTailwindModifiers(prefixStr) {
  const parts = prefixStr ? prefixStr.split(':').filter(Boolean) : [];
  let theme = 'any';
  let platform = 'any';
  let hasActive = false;
  for (const part of parts) {
    if (part === 'dark' || part === 'light') {
      if (theme !== 'any' && theme !== part) return null;
      theme = part;
    } else if (part === 'ios' || part === 'android' || part === 'web') {
      if (platform !== 'any' && platform !== part) return null;
      platform = part;
    } else if (part === 'active') {
      hasActive = true;
    }
  }
  if (platform === 'web') return null;
  const complexity = (theme !== 'any' ? 1 : 0) + (platform !== 'any' ? 1 : 0) + (hasActive ? 1 : 0);
  const modifierKey = [...new Set(parts)].sort().join(':');
  return { theme, platform, hasActive, complexity, modifierKey };
}

function splitClassTokens(text) {
  return typeof text === 'string' ? text.split(/\s+/).filter(Boolean) : [];
}

function mergeTailwindRadiusTokens(radiusTokens) {
  const out = [];
  for (const token of radiusTokens) {
    const match = tailwindRadiusExpr.exec(token);
    if (!match) continue;
    const mods = parseTailwindModifiers(match[1]);
    if (!mods) continue;
    const side = match[2];
    if (!side) {
      for (let i = out.length - 1; i >= 0; i -= 1) {
        if (out[i].modifierKey === mods.modifierKey) out.splice(i, 1);
      }
    } else {
      const covered = new Set(tailwindCornerGroups[side]);
      for (let i = out.length - 1; i >= 0; i -= 1) {
        if (out[i].modifierKey !== mods.modifierKey || !out[i].side) continue;
        const prevCorners = tailwindCornerGroups[out[i].side];
        if (prevCorners.every((corner) => covered.has(corner))) {
          out.splice(i, 1);
        }
      }
    }
    out.push({ token, modifierKey: mods.modifierKey, side });
  }
  return out.map((entry) => entry.token);
}

function resolvePressSurfaceRadiusTokens(sourceCode, specNode, prop, seen = new Set()) {
  const node = unwrap(specNode);
  if (!node || !pressSurfaceRadiusProps.has(prop)) return null;
  if (node.type === 'MemberExpression') {
    const obj = unwrap(node.object);
    if (obj?.type !== 'Identifier') return null;
    const imported = importedBinding(sourceCode, obj);
    if (
      imported &&
      imported.name === 'pressSurface' &&
      /(?:^|\/)press-surface(?:\.[cm]?[jt]s)?$/.test(imported.source)
    ) {
      const surfaceKey = memberName(node);
      const token = pressSurfaceRadiusTokens[surfaceKey]?.[prop] ?? 'rounded-lg';
      return [token];
    }
    return null;
  }
  if (node.type === 'ConditionalExpression') {
    const left = resolvePressSurfaceRadiusTokens(sourceCode, node.consequent, prop, seen);
    const right = resolvePressSurfaceRadiusTokens(sourceCode, node.alternate, prop, seen);
    if (!left || !right) return null;
    return [...new Set([...left, ...right])];
  }
  if (node.type === 'Identifier') {
    const resolved = localValue(sourceCode, node);
    if (resolved && resolved !== node && !seen.has(resolved)) {
      const nextSeen = new Set(seen);
      nextSeen.add(resolved);
      return resolvePressSurfaceRadiusTokens(sourceCode, resolved, prop, nextSeen);
    }
  }
  return null;
}

function atomsToAssumption(atoms) {
  if (atoms.length === 0) return undefined;
  const out = {};
  for (const { key, expected } of atoms) {
    if (key in out && out[key] !== expected) return null;
    out[key] = expected;
  }
  return out;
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

function withAssumptionSets(branches, assumptionSets) {
  const out = [];
  for (const assumption of assumptionSets) {
    if (!assumption) {
      out.push(...branches);
      continue;
    }
    for (const branch of branches) {
      const merged = mergeAssumptions(branch.assumptions, assumption);
      if (merged !== null) out.push({ ...branch, assumptions: merged });
    }
  }
  return out;
}

function resolveCornerRadiiForEnv(radiusTokens, env, allowActiveRadius) {
  let overall = null;
  const corners = { tl: undefined, tr: undefined, bl: undefined, br: undefined };
  const tiers = [[], [], [], []];
  for (const token of radiusTokens) {
    const match = tailwindRadiusExpr.exec(token);
    if (!match) continue;
    const mods = parseTailwindModifiers(match[1]);
    if (!mods) continue;
    if (mods.theme !== 'any' && mods.theme !== env.theme) continue;
    if (mods.platform !== 'any' && mods.platform !== env.platform) continue;
    if (mods.hasActive && !allowActiveRadius) continue;
    tiers[mods.complexity].push(match);
  }
  for (const bucket of tiers) {
    for (const match of bucket) {
      const side = match[2];
      const value = match[3] ?? 'DEFAULT';
      const resolved = zeroRadiusValue.test(value) ? null : value;
      if (!side) {
        overall = resolved;
      } else {
        for (const corner of tailwindCornerGroups[side]) {
          corners[corner] = resolved;
        }
      }
    }
  }
  return {
    tl: corners.tl !== undefined ? corners.tl : overall,
    tr: corners.tr !== undefined ? corners.tr : overall,
    bl: corners.bl !== undefined ? corners.bl : overall,
    br: corners.br !== undefined ? corners.br : overall,
  };
}

function buildConditionAssumptionSets(node, collect) {
  const trueAtoms = collect(node, false);
  const falseAtoms = collect(node, true);
  const resolveSets = (primary, secondary) => {
    if (secondary.length > 1 && primary.length <= 1) {
      return secondary.map(({ key, expected }) => ({ [key]: !expected }));
    }
    const merged = atomsToAssumption(primary);
    return merged === null ? [] : [merged];
  };
  return {
    trueSets: resolveSets(trueAtoms, falseAtoms),
    falseSets: resolveSets(falseAtoms, trueAtoms),
  };
}

const androidBorderSideMap = {
  all: ['t', 'b', 'l', 'r'],
  t: ['t'],
  b: ['b'],
  l: ['l'],
  r: ['r'],
  s: ['l'],
  e: ['r'],
  x: ['l', 'r'],
  y: ['t', 'b'],
};

function createClassNameBranchEvaluator(
  sourceCode,
  {
    emptyExtra,
    evalCond = () => 'unknown',
    extraKey,
    extractExtra,
    hasExtra,
    mergeExtra,
    pressFlip = () => ({ activates: false, deactivates: false }),
  },
) {
  const emptyBranch = [{ radiusTokens: [], extra: emptyExtra, assumptions: undefined }];

  function collectConjuncts(node, negated = false) {
    node = unwrap(node);
    if (!node) return [];
    if (node.type === 'Literal' && typeof node.value === 'boolean') return [];
    if (evalCond(node) !== 'unknown') return [];
    if (node.type === 'UnaryExpression' && node.operator === '!') {
      return collectConjuncts(node.argument, !negated);
    }
    if (node.type === 'LogicalExpression') {
      const leftVal = evalCond(node.left);
      const rightVal = evalCond(node.right);
      if (!negated && node.operator === '&&') {
        return [...collectConjuncts(node.left, false), ...collectConjuncts(node.right, false)];
      }
      if (negated && node.operator === '||') {
        return [...collectConjuncts(node.left, true), ...collectConjuncts(node.right, true)];
      }
      if (!negated && node.operator === '||') {
        if (leftVal === 'false') return collectConjuncts(node.right, false);
        if (rightVal === 'false') return collectConjuncts(node.left, false);
      }
      if (negated && node.operator === '&&') {
        if (leftVal === 'true') return collectConjuncts(node.right, true);
        if (rightVal === 'true') return collectConjuncts(node.left, true);
      }
    }
    return [{ key: sourceCode.getText(node), expected: !negated }];
  }

  const conditionAssumptionSets = (node) => buildConditionAssumptionSets(node, collectConjuncts);
  const isInert = (branches) =>
    branches.every((branch) => branch.radiusTokens.length === 0 && !hasExtra(branch.extra));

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
      const key = `${extraKey(branch.extra)}|${branch.radiusTokens.join(' ')}|${assumptionKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(branch);
      if (out.length >= 64) break;
    }
    return out;
  }

  function combineBranches(listOfBranchSets) {
    let results = emptyBranch;
    for (const branchSet of listOfBranchSets) {
      const next = [];
      for (const base of results) {
        for (const branch of branchSet) {
          const assumptions = mergeAssumptions(base.assumptions, branch.assumptions);
          if (assumptions === null) continue;
          next.push({
            radiusTokens: [...base.radiusTokens, ...branch.radiusTokens],
            extra: mergeExtra(base.extra, branch.extra),
            assumptions,
          });
        }
      }
      results = dedupeBranches(next);
    }
    return results;
  }

  function tokensBranch(tokens, activeFlag) {
    return [
      {
        radiusTokens: tokens.filter((token) => tailwindRadiusExpr.test(token)),
        extra: extractExtra(tokens, activeFlag),
        assumptions: undefined,
      },
    ];
  }

  function resolveSpreadArg(argNode, prop, current, seen, activeFlag) {
    argNode = unwrap(argNode);
    if (!argNode) return current;
    if (argNode.type === 'ObjectExpression') {
      return resolveObjectProperty(argNode, prop, seen, activeFlag, current);
    }
    if (argNode.type === 'LogicalExpression' && argNode.operator === '&&') {
      const condVal = evalCond(argNode.left);
      if (condVal === 'false') return current;
      const overrideBranches = resolveSpreadArg(argNode.right, prop, current, seen, activeFlag);
      if (condVal === 'true') return overrideBranches;
      const { trueSets, falseSets } = conditionAssumptionSets(argNode.left);
      return dedupeBranches([
        ...withAssumptionSets(current, falseSets),
        ...withAssumptionSets(overrideBranches, trueSets),
      ]);
    }
    if (argNode.type === 'ConditionalExpression') {
      const condVal = evalCond(argNode.test);
      if (condVal === 'true') {
        return resolveSpreadArg(argNode.consequent, prop, current, seen, activeFlag);
      }
      if (condVal === 'false') {
        return resolveSpreadArg(argNode.alternate, prop, current, seen, activeFlag);
      }
      const consBranches = resolveSpreadArg(argNode.consequent, prop, current, seen, activeFlag);
      const altBranches = resolveSpreadArg(argNode.alternate, prop, current, seen, activeFlag);
      const { trueSets, falseSets } = conditionAssumptionSets(argNode.test);
      return dedupeBranches([
        ...withAssumptionSets(consBranches, trueSets),
        ...withAssumptionSets(altBranches, falseSets),
      ]);
    }
    if (argNode.type === 'Identifier') {
      const resolved = localValue(sourceCode, argNode);
      if (resolved && resolved !== argNode && !seen.has(resolved)) {
        const nextSeen = new Set(seen);
        nextSeen.add(resolved);
        return resolveSpreadArg(resolved, prop, current, nextSeen, activeFlag);
      }
    }
    return dedupeBranches([...current, ...emptyBranch]);
  }

  function resolveObjectProperty(objectNode, prop, seen, activeFlag, initial = emptyBranch) {
    let current = initial;
    for (const entry of objectNode.properties) {
      if (entry.type === 'Property') {
        if (propertyName(entry) === prop) current = evaluate(entry.value, seen, activeFlag);
        continue;
      }
      if (entry.type === 'SpreadElement') {
        current = resolveSpreadArg(entry.argument, prop, current, seen, activeFlag);
      }
    }
    return current;
  }

  function evaluate(node, seen = new Set(), activeFlag = false, objectValues = false) {
    node = unwrap(node);
    if (!node) return emptyBranch;

    if (node.type === 'Literal') return tokensBranch(splitClassTokens(node.value), activeFlag);

    if (node.type === 'TemplateLiteral') {
      const parts = [];
      for (let i = 0; i < node.quasis.length; i += 1) {
        parts.push(tokensBranch(splitClassTokens(node.quasis[i].value.cooked ?? ''), activeFlag));
        if (i < node.expressions.length) {
          parts.push(evaluate(node.expressions[i], seen, activeFlag));
        }
      }
      return combineBranches(parts);
    }

    if (node.type === 'ConditionalExpression') {
      const whenActive = evalCond(node.test);
      const flip = pressFlip(node.test);
      const consequentActive = activeFlag || flip.activates;
      const alternateActive = activeFlag || flip.deactivates;
      if (whenActive === 'true') return evaluate(node.consequent, seen, consequentActive);
      if (whenActive === 'false') return evaluate(node.alternate, seen, alternateActive);
      const consequent = evaluate(node.consequent, seen, consequentActive);
      const alternate = evaluate(node.alternate, seen, alternateActive);
      if (isInert(consequent) && isInert(alternate)) return emptyBranch;
      const { trueSets, falseSets } = conditionAssumptionSets(node.test);
      return dedupeBranches([
        ...withAssumptionSets(consequent, trueSets),
        ...withAssumptionSets(alternate, falseSets),
      ]);
    }

    if (node.type === 'LogicalExpression') {
      if (node.operator === '&&') {
        const whenActive = evalCond(node.left);
        if (whenActive === 'false') return emptyBranch;
        const rightActive = activeFlag || pressFlip(node.left).activates;
        if (whenActive === 'true') return evaluate(node.right, seen, rightActive);
        const right = evaluate(node.right, seen, rightActive);
        if (isInert(right)) return emptyBranch;
        const { trueSets, falseSets } = conditionAssumptionSets(node.left);
        return dedupeBranches([
          ...withAssumptionSets(emptyBranch, falseSets),
          ...withAssumptionSets(right, trueSets),
        ]);
      }
      return dedupeBranches([
        ...evaluate(node.left, seen, activeFlag),
        ...evaluate(node.right, seen, activeFlag),
      ]);
    }

    if (node.type === 'ArrayExpression') {
      return combineBranches(node.elements.map((el) => evaluate(el, seen, activeFlag)));
    }

    if (node.type === 'CallExpression' && node.callee.name === 'cn') {
      return dedupeBranches(
        combineBranches(node.arguments.map((arg) => evaluate(arg, seen, activeFlag))).map(
          (branch) => ({
            ...branch,
            radiusTokens: mergeTailwindRadiusTokens(branch.radiusTokens),
          }),
        ),
      );
    }

    if (node.type === 'ObjectExpression') {
      if (objectValues) {
        const branches = [];
        for (const prop of node.properties) {
          if (prop.type === 'Property') branches.push(...evaluate(prop.value, seen, activeFlag));
        }
        return branches.length > 0 ? dedupeBranches(branches) : emptyBranch;
      }
      const parts = [];
      for (const prop of node.properties) {
        if (prop.type !== 'Property') continue;
        const whenActive = evalCond(prop.value);
        if (whenActive === 'false') continue;
        const propActive = activeFlag || pressFlip(prop.value).activates;
        let keyBranches;
        if (prop.computed || prop.key?.type === 'Literal') {
          keyBranches = evaluate(prop.key, seen, propActive);
        } else if (prop.key?.type === 'Identifier') {
          keyBranches = tokensBranch([prop.key.name], propActive);
        } else {
          continue;
        }
        if (isInert(keyBranches)) continue;
        if (whenActive === 'true') {
          parts.push(keyBranches);
        } else {
          const { trueSets, falseSets } = conditionAssumptionSets(prop.value);
          parts.push(
            dedupeBranches([
              ...withAssumptionSets(emptyBranch, falseSets),
              ...withAssumptionSets(keyBranches, trueSets),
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
        return evaluate(resolved, nextSeen, activeFlag, objectValues);
      }
      return emptyBranch;
    }

    if (node.type === 'MemberExpression') {
      const prop = memberName(node);
      const target = localValue(sourceCode, node.object);
      if (target?.type === 'ObjectExpression' && !seen.has(target)) {
        const nextSeen = new Set(seen);
        nextSeen.add(target);
        if (prop !== undefined) {
          return resolveObjectProperty(target, prop, nextSeen, activeFlag);
        }
        return evaluate(target, nextSeen, activeFlag, true);
      }
      const surfaceTokens = resolvePressSurfaceRadiusTokens(sourceCode, node.object, prop, seen);
      if (surfaceTokens) {
        return surfaceTokens.map((token) => ({
          radiusTokens: [token],
          extra: emptyExtra,
          assumptions: undefined,
        }));
      }
      return emptyBranch;
    }

    return emptyBranch;
  }

  return evaluate;
}

/**
 * Android Fabric (RN 0.88.1) omits `borderRadii` from `ViewShadowNode::formsView`, and leaves
 * `enableAccumulatedUpdatesInRawPropsAndroid` / `enablePropsUpdateReconciliationAndroid` false.
 * When a flattened `<View>` with an existing non-zero `rounded-*` later flips `formsView` to true
 * (e.g. toggling `bg-*`, `border`, `shadow-*`, or `overflow-hidden`), the `CreateMutation` diff
 * omits the unchanged `borderRadius`, dropping the corners to 90°.
 */
function noFlattenableRoundedView({ sourceCode, report }) {
  const modifierTokenExpr = /^((?:(?:ios|android|web|native|dark|light|active):)*)(.+)$/;
  const nonPaintBgExpr =
    /^bg-(?:transparent|none|clip-|origin-|repeat|no-repeat|fixed|local|scroll|auto|cover|contain|center|top|bottom|left|right|position-|size-)/;
  const zeroOpacitySuffixExpr = /\/(?:0|\[0(?:\.0+)?%?\])$/;
  const borderWidthExpr =
    /^border(?:-(t|b|l|r|x|y|s|e))?(?:-(0|[0-9]+(?:\.[0-9]+)?|\[(?:length:)?[0-9.]+(?:px|dp|rem|em|pt)?\]))?$/;
  const shadowSizeExpr =
    /^shadow(?:-(?:none|2xs|xs|sm|md|lg|xl|2xl|\[(?!(?:#|rgb|hsl|color:))[^\]]+\]))?$/;
  const outlineWidthExpr =
    /^outline(?:-(?:none|0|[0-9]+(?:\.[0-9]+)?|\[(?:length:)?[0-9.]+(?:px|dp|rem|em|pt)?\]))?$/;
  const opacityExpr = /^opacity-([0-9]+(?:\.[0-9]+)?|\[[^\]]+\])$/;
  const nonZeroTransformExpr =
    /^(?:-?(?:scale|rotate|skew|translate)(?:-[xy])?-(?!0(?:\.0+)?$)(?!\[0(?:[a-z%]+)?\]$))(?!(?:scale(?:-[xy])?-(?:100|\[1(?:\.0+)?\]))$)/;
  const nonFlatteningBoolProps = new Set([
    'accessible',
    'accessibilityElementsHidden',
    'accessibilityViewIsModal',
    'removeClippedSubviews',
    'needsOffscreenAlphaCompositing',
    'renderToHardwareTextureAndroid',
    'focusable',
    'screenReaderFocusable',
  ]);
  const nonFlatteningEventPropExpr =
    /^on(?:Touch|Pointer|Responder|(?:Start|Move)ShouldSetResponder|Click)/;
  const borderWidthStylePropExpr = /^(?:border(?:Top|Bottom|Left|Right|Start|End)?|outline)Width$/;

  function isPlainNativeView(opening) {
    const nameNode = opening.name;
    if (nameNode?.type === 'JSXIdentifier') {
      if (nameNode.name !== 'View') return false;
      if (!binding(sourceCode, nameNode)) return true;
    } else if (nameNode?.type !== 'JSXMemberExpression') {
      return false;
    }
    const imported = importedBinding(sourceCode, nameNode);
    return Boolean(
      imported &&
      (imported.source === 'react-native' || imported.source === 'uniwind') &&
      imported.name === 'View',
    );
  }

  function isNonEmptyStringExpr(expr) {
    const node = unwrap(expr);
    if (!node) return false;
    if (node.type === 'Literal') return typeof node.value === 'string' && node.value.length > 0;
    return (
      node.type === 'TemplateLiteral' &&
      node.quasis.some((quasi) => (quasi.value.cooked ?? '').length > 0)
    );
  }

  function stylePropFormsView(key, val) {
    if (key === 'backgroundColor' || key === 'shadowColor') {
      return (
        (val.type === 'Literal' &&
          typeof val.value === 'string' &&
          val.value !== 'transparent' &&
          val.value !== 'rgba(0,0,0,0)') ||
        (val.type === 'Identifier' && val.name !== 'undefined') ||
        val.type === 'MemberExpression'
      );
    }
    if (key === 'overflow') {
      return val.type === 'Literal' && (val.value === 'hidden' || val.value === 'scroll');
    }
    if (key === 'display') return val.type === 'Literal' && val.value === 'none';
    if (key === 'opacity') {
      const num = numericLiteral(val);
      return num !== undefined && num !== 1;
    }
    if (key === 'elevation') {
      const num = numericLiteral(val);
      return num !== undefined && num !== 0;
    }
    if (borderWidthStylePropExpr.test(key)) {
      const num = numericLiteral(val);
      return num !== undefined && num > 0;
    }
    if (key === 'boxShadow') {
      return (
        val.type === 'Literal' &&
        typeof val.value === 'string' &&
        val.value !== '' &&
        val.value !== 'none'
      );
    }
    return key === 'transform' && val.type === 'ArrayExpression' && val.elements.length > 0;
  }

  function styleExprFormsView(expr, seen = new Set()) {
    const node = unwrap(expr);
    if (!node) return false;
    if (node.type === 'Identifier') {
      const resolved = localValue(sourceCode, node);
      if (resolved && resolved !== node && !seen.has(resolved)) {
        const nextSeen = new Set(seen);
        nextSeen.add(resolved);
        return styleExprFormsView(resolved, nextSeen);
      }
      return false;
    }
    if (node.type === 'MemberExpression') {
      const prop = memberName(node);
      if (prop === undefined) return false;
      const target = localValue(sourceCode, node.object);
      const sheetObj =
        target?.type === 'CallExpression' &&
        memberName(target.callee) === 'create' &&
        target.arguments[0]?.type === 'ObjectExpression'
          ? target.arguments[0]
          : target?.type === 'ObjectExpression'
            ? target
            : null;
      if (sheetObj && !seen.has(sheetObj)) {
        const nextSeen = new Set(seen);
        nextSeen.add(sheetObj);
        for (const entry of sheetObj.properties) {
          if (entry.type === 'Property' && propertyName(entry) === prop) {
            return styleExprFormsView(entry.value, nextSeen);
          }
        }
      }
      return false;
    }
    if (node.type === 'ArrayExpression') {
      return node.elements.some((el) => styleExprFormsView(el, seen));
    }
    if (node.type === 'ObjectExpression') {
      return node.properties.some((prop) => {
        if (prop.type !== 'Property') return false;
        const key = propertyName(prop);
        const val = unwrap(prop.value);
        return Boolean(key && val && stylePropFormsView(key, val));
      });
    }
    return false;
  }

  function hasNonFlatteningProps(opening) {
    for (const attr of opening.attributes) {
      if (attr.type !== 'JSXAttribute' || attr.name?.type !== 'JSXIdentifier') continue;
      const name = attr.name.name;
      const expr =
        attr.value?.type === 'JSXExpressionContainer' ? unwrap(attr.value.expression) : attr.value;

      if (name === 'collapsable' && expr?.type === 'Literal' && expr.value === false) return true;
      if (
        name === 'pointerEvents' &&
        expr?.type === 'Literal' &&
        (expr.value === 'none' || expr.value === 'box-only')
      ) {
        return true;
      }
      if (
        nonFlatteningBoolProps.has(name) &&
        (!attr.value || (expr?.type === 'Literal' && expr.value === true))
      ) {
        return true;
      }
      if (
        name === 'importantForAccessibility' &&
        expr?.type === 'Literal' &&
        typeof expr.value === 'string' &&
        expr.value !== 'auto'
      ) {
        return true;
      }
      if ((name === 'testID' || name === 'nativeID') && isNonEmptyStringExpr(expr)) return true;
      if (
        nonFlatteningEventPropExpr.test(name) &&
        expr &&
        (expr.type === 'ArrowFunctionExpression' ||
          expr.type === 'FunctionExpression' ||
          (expr.type === 'Identifier' && expr.name !== 'undefined'))
      ) {
        return true;
      }
      if (name === 'style' && styleExprFormsView(expr)) return true;
    }
    return false;
  }

  function classifyVisualToken(token) {
    const match = modifierTokenExpr.exec(token);
    if (!match) return null;
    const mods = parseTailwindModifiers(match[1]);
    if (!mods || mods.hasActive) return null;
    if (mods.platform !== 'any' && mods.platform !== 'android') return null;
    const raw = match[2].replace(/^!|!$/g, '');

    if (raw.startsWith('bg-')) {
      if (raw === 'bg-transparent' || raw === 'bg-none' || zeroOpacitySuffixExpr.test(raw)) {
        return { kind: 'bg', active: false, mods };
      }
      return nonPaintBgExpr.test(raw) ? null : { kind: 'bg', active: true, mods };
    }
    const borderMatch = borderWidthExpr.exec(raw);
    if (borderMatch) {
      const val = borderMatch[2];
      const isZero = val !== undefined && /^(?:0|\[(?:length:)?0(?:\.0+)?[a-z%]*\])$/.test(val);
      return { kind: 'border', side: borderMatch[1] ?? 'all', active: !isZero, mods };
    }
    if (raw === 'overflow-hidden' || raw === 'overflow-scroll') {
      return { kind: 'overflow', active: true, mods };
    }
    if (raw === 'overflow-visible') return { kind: 'overflow', active: false, mods };
    if (shadowSizeExpr.test(raw)) return { kind: 'shadow', active: raw !== 'shadow-none', mods };
    if (outlineWidthExpr.test(raw)) {
      const isZero =
        raw === 'outline-none' ||
        raw === 'outline-0' ||
        /^outline-\[(?:length:)?0(?:\.0+)?[a-z%]*\]$/.test(raw);
      return { kind: 'outline', active: !isZero, mods };
    }
    const opacityMatch = opacityExpr.exec(raw);
    if (opacityMatch) {
      const val = opacityMatch[1];
      return { kind: 'opacity', active: val !== '100' && !/^\[1(?:\.0+)?\]$/.test(val), mods };
    }
    if (raw === 'hidden') return { kind: 'hidden', active: true, mods };
    if (raw === 'flex' || raw === 'block' || raw === 'inline') {
      return { kind: 'hidden', active: false, mods };
    }
    if (raw === 'transform-none') return { kind: 'transform', active: false, mods };
    return nonZeroTransformExpr.test(raw) ? { kind: 'transform', active: true, mods } : null;
  }

  const evaluate = createClassNameBranchEvaluator(sourceCode, {
    emptyExtra: [],
    extraKey: (visualTokens) => visualTokens.join(' '),
    extractExtra: (tokens) => tokens.filter((token) => classifyVisualToken(token) !== null),
    hasExtra: (visualTokens) => visualTokens.length > 0,
    mergeExtra: (left, right) => [...left, ...right],
  });

  function resolveAndroidSurfaceState(visualTokens, theme) {
    const tiers = [[], [], [], []];
    for (const token of visualTokens) {
      const info = classifyVisualToken(token);
      if (!info) continue;
      if (info.mods.theme !== 'any' && info.mods.theme !== theme) continue;
      tiers[info.mods.complexity].push(info);
    }
    const flags = {
      bg: false,
      hidden: false,
      opacity: false,
      outline: false,
      overflow: false,
      shadow: false,
      transform: false,
    };
    const borderSides = { t: false, b: false, l: false, r: false };

    for (const bucket of tiers) {
      for (const info of bucket) {
        if (info.kind === 'border') {
          for (const side of androidBorderSideMap[info.side] ?? androidBorderSideMap.all) {
            borderSides[side] = info.active;
          }
        } else {
          flags[info.kind] = info.active;
        }
      }
    }
    const hasBorder = borderSides.t || borderSides.b || borderSides.l || borderSides.r;
    const needsRadius = flags.bg || hasBorder || flags.overflow || flags.shadow || flags.outline;
    const formsView = needsRadius || flags.opacity || flags.hidden || flags.transform;
    return { formsView, needsRadius };
  }

  function sharesNonZeroCorner(left, right) {
    return (
      (left.tl !== null && left.tl === right.tl) ||
      (left.tr !== null && left.tr === right.tr) ||
      (left.bl !== null && left.bl === right.bl) ||
      (left.br !== null && left.br === right.br)
    );
  }

  return {
    'JSXAttribute[name.name="className"]'(node) {
      const opening = node.parent;
      if (opening?.type !== 'JSXOpeningElement' || !isPlainNativeView(opening)) return;
      if (hasNonFlatteningProps(opening)) return;

      const expr =
        node.value?.type === 'JSXExpressionContainer' ? node.value.expression : node.value;
      const branches = evaluate(expr);
      const states = [];
      for (const branch of branches) {
        for (const theme of ['light', 'dark']) {
          const corners = resolveCornerRadiiForEnv(
            branch.radiusTokens,
            { platform: 'android', theme },
            false,
          );
          const { formsView, needsRadius } = resolveAndroidSurfaceState(branch.extra, theme);
          states.push({ corners, formsView, needsRadius });
        }
      }

      const restingRounded = states.filter(
        (state) =>
          !state.formsView &&
          (state.corners.tl !== null ||
            state.corners.tr !== null ||
            state.corners.bl !== null ||
            state.corners.br !== null),
      );
      if (restingRounded.length === 0) return;

      const activeRounded = states.filter((state) => state.needsRadius);
      if (activeRounded.length === 0) return;

      for (const resting of restingRounded) {
        for (const active of activeRounded) {
          if (sharesNonZeroCorner(resting.corners, active.corners)) {
            report({ node, messageId: 'flattenableRoundedView' });
            return;
          }
        }
      }
    },
  };
}

const iconPresentationProp = new Set([
  'size',
  'width',
  'height',
  'color',
  'fill',
  'stroke',
  'strokeWidth',
  'className',
  'style',
]);
function isAppIconTag(sourceCode, nameNode) {
  if (!nameNode) return false;
  return resolveStaticValues(sourceCode, nameNode).some((target) => {
    if (target.type === 'JSXIdentifier' || target.type === 'Identifier') {
      const def = binding(sourceCode, target)?.defs[0]?.node;
      if (
        (def?.type === 'ImportDefaultSpecifier' || def?.type === 'ImportSpecifier') &&
        typeof def.parent?.source?.value === 'string'
      ) {
        return def.parent.source.value.startsWith('@cherrystudio/app-icons/icons/');
      }
      return false;
    }
    const imported = importedBinding(sourceCode, target);
    return Boolean(imported?.source?.startsWith('@cherrystudio/app-icons/icons/'));
  });
}
function noIconPresentationProps({ sourceCode, report }) {
  function check(node, prop) {
    if (prop && iconPresentationProp.has(prop)) {
      report({ node, messageId: 'iconPresentation', data: { prop } });
    }
  }
  const seen = new Set();
  function spread(node) {
    const value = localValue(sourceCode, node);
    if (!value || seen.has(value)) return;
    seen.add(value);
    if (value.type === 'ObjectExpression') {
      for (const entry of value.properties) {
        if (entry.type === 'SpreadElement') spread(entry.argument);
        else check(entry, propertyName(entry));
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
    JSXOpeningElement({ name, attributes }) {
      if (!isAppIconTag(sourceCode, name)) return;
      for (const attr of attributes) {
        if (attr.type === 'JSXAttribute') check(attr, attr.name.name);
        else if (attr.type === 'JSXSpreadAttribute') spread(attr.argument);
      }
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
    'no-icon-presentation-props': {
      meta: {
        schema: [],
        messages: {
          iconPresentation:
            '[cherry-ui] Do not pass "{{prop}}" to @cherrystudio/app-icons in product code. Pass the icon bare into the owning CherryUI slot so CherryUI controls its size and color.',
        },
      },
      create: noIconPresentationProps,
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
            "[cherry-motion] Avoid hand-wiring Pressable press-scale animations -> Use TactilePressable from '@cherrystudio/ui/components' so press physics and hit-target stability stay consistent -> See DESIGN.md#motion.",
        },
      },
      create: noManualPressScale,
    },
    'no-inline-motion-config': {
      meta: {
        schema: [],
        messages: {
          hardcoded:
            '[cherry-motion] Hardcoded motion config -> Use shared tokens (spring.*, duration.*, easing.*, pressMotion) from packages/ui/src/motion/tokens inside packages/ui, or CherryUI motion components in product code -> See DESIGN.md#motion.',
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
        return {
          CallExpression(node) {
            visitAnimatedStyleLayoutProperties(sourceCode, node, seen, (property, prop) => {
              context.report({ node: property, messageId: 'layout', data: { prop } });
            });
          },
        };
      },
    },
    'no-keyboard-layout-animated-style': {
      meta: {
        schema: [],
        messages: {
          keyboardLayout:
            '[cherry-motion] Animating layout property "{{prop}}" with high-frequency signal "{{signal}}" in useAnimatedStyle triggers synchronous Fabric Yoga commits every frame -> Split static layout from GPU-only transform/opacity -> See docs/references/performance-guardrails.md.',
        },
      },
      create(context) {
        const { sourceCode } = context;
        const seen = new Set();
        function findSignalInNode(body, visited, depth) {
          let found;
          someInBody(sourceCode, body, (child) => {
            if (child.type !== 'Identifier') return false;
            if (
              child.parent?.type === 'Property' &&
              !child.parent.computed &&
              child.parent.key === child
            ) {
              return false;
            }
            if (keyboardLayoutSignals.has(child.name)) {
              found = child.name;
              return true;
            }
            const isMemberProperty =
              child.parent?.type === 'MemberExpression' &&
              !child.parent.computed &&
              child.parent.property === child;
            if (!isMemberProperty) {
              const def = binding(sourceCode, child)?.defs[0];
              const rawInit = def?.parent?.kind === 'const' ? unwrap(def.node.init) : undefined;
              const defInit =
                rawInit?.type === 'Identifier' ? localValue(sourceCode, rawInit) : rawInit;
              if (defInit?.type === 'CallExpression') {
                const imported = importedBinding(sourceCode, defInit.callee);
                const calleeName =
                  imported?.name ??
                  (defInit.callee.type === 'Identifier' ? defInit.callee.name : undefined);
                if (
                  calleeName === 'useReanimatedKeyboardAnimation' &&
                  (!imported || imported.source === 'react-native-keyboard-controller')
                ) {
                  found = `${calleeName}.${child.name}`;
                  return true;
                }
              }
            }
            if (depth < 2 && !isMemberProperty && !visited.has(child.name)) {
              visited.add(child.name);
              const init = localValue(sourceCode, child);
              if (init && init !== child) {
                if (init.type === 'CallExpression') {
                  const innerFn = localValue(sourceCode, init.arguments[0]);
                  if (functionTypes.has(innerFn?.type)) {
                    found = findSignalInNode(innerFn.body, visited, depth + 1);
                    if (found) return true;
                  }
                }
                found = findSignalInNode(init, visited, depth + 1);
                if (found) return true;
              }
            }
            return false;
          });
          return found;
        }
        function findSignal(body) {
          return findSignalInNode(body, new Set(), 0);
        }
        return {
          CallExpression(node) {
            visitAnimatedStyleLayoutProperties(
              sourceCode,
              node,
              seen,
              (property, prop, signal) => {
                context.report({
                  node: property,
                  messageId: 'keyboardLayout',
                  data: { prop, signal },
                });
              },
              findSignal,
            );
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
            '[cherry-ui] Arbitrary size "{{className}}" -> Use the Tailwind spacing scale or a semantic layout container (PageContainer / ReadingFrame) from @cherrystudio/ui/layout.',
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
        const bgExpr = /^((?:(?:ios|android|web|native|dark|light|active):)*)bg-/;
        const envCells = [
          { key: 'ios:light', platform: 'ios', theme: 'light' },
          { key: 'ios:dark', platform: 'ios', theme: 'dark' },
          { key: 'android:light', platform: 'android', theme: 'light' },
          { key: 'android:dark', platform: 'android', theme: 'dark' },
        ];
        const activePseudoElements = new Set([
          'Pressable',
          'TouchableOpacity',
          'TouchableHighlight',
          'TouchableWithoutFeedback',
          'TouchableNativeFeedback',
          'Text',
          'TextInput',
        ]);

        function elementSupportsActivePseudo(jsxAttrNode) {
          const opening = jsxAttrNode.parent;
          if (opening?.type !== 'JSXOpeningElement') return false;
          const nameNode = opening.name;
          const name =
            nameNode?.type === 'JSXIdentifier'
              ? nameNode.name
              : nameNode?.type === 'JSXMemberExpression' &&
                  nameNode.property?.type === 'JSXIdentifier'
                ? nameNode.property.name
                : undefined;
          if (!name) return false;
          return activePseudoElements.has(name) || name.endsWith('Pressable');
        }

        function evalCond(node, pressedVal) {
          node = unwrap(node);
          if (!node) return 'unknown';
          if (node.type === 'Literal' && typeof node.value === 'boolean') {
            return node.value ? 'true' : 'false';
          }
          if (node.type === 'Identifier') {
            return node.name === 'pressed' ? (pressedVal ? 'true' : 'false') : 'unknown';
          }
          if (node.type === 'MemberExpression') {
            return memberName(node) === 'pressed' ? (pressedVal ? 'true' : 'false') : 'unknown';
          }
          if (node.type === 'UnaryExpression' && node.operator === '!') {
            const inner = evalCond(node.argument, pressedVal);
            return inner === 'true' ? 'false' : inner === 'false' ? 'true' : 'unknown';
          }
          if (node.type === 'LogicalExpression') {
            const left = evalCond(node.left, pressedVal);
            const right = evalCond(node.right, pressedVal);
            if (node.operator === '&&') {
              if (left === 'false' || right === 'false') return 'false';
              if (left === 'true' && right === 'true') return 'true';
              return 'unknown';
            }
            if (node.operator === '||') {
              if (left === 'true' || right === 'true') return 'true';
              if (left === 'false' && right === 'false') return 'false';
              return 'unknown';
            }
          }
          if (node.type === 'BinaryExpression') {
            const left = evalCond(node.left, pressedVal);
            const right = evalCond(node.right, pressedVal);
            if (left !== 'unknown' && right !== 'unknown') {
              const equal = left === right;
              if (node.operator === '===' || node.operator === '==') {
                return equal ? 'true' : 'false';
              }
              if (node.operator === '!==' || node.operator === '!=') {
                return equal ? 'false' : 'true';
              }
            }
          }
          return 'unknown';
        }

        function pressFlip(node) {
          node = unwrap(node);
          if (!node) return { activates: false, deactivates: false };
          if (node.type === 'Identifier') {
            return { activates: node.name === 'pressed', deactivates: false };
          }
          if (node.type === 'MemberExpression') {
            return { activates: memberName(node) === 'pressed', deactivates: false };
          }
          if (node.type === 'UnaryExpression' && node.operator === '!') {
            const inner = pressFlip(node.argument);
            return { activates: inner.deactivates, deactivates: inner.activates };
          }
          if (node.type === 'LogicalExpression') {
            const left = pressFlip(node.left);
            const right = pressFlip(node.right);
            if (node.operator === '&&') {
              return {
                activates:
                  (left.activates && evalCond(node.right, true) !== 'false') ||
                  (right.activates && evalCond(node.left, true) !== 'false'),
                deactivates:
                  (left.deactivates && evalCond(node.right, false) !== 'false') ||
                  (right.deactivates && evalCond(node.left, false) !== 'false'),
              };
            }
            if (node.operator === '||') {
              return {
                activates:
                  (left.activates && evalCond(node.right, false) !== 'true') ||
                  (right.activates && evalCond(node.left, false) !== 'true'),
                deactivates:
                  (left.deactivates && evalCond(node.right, true) !== 'true') ||
                  (right.deactivates && evalCond(node.left, true) !== 'true'),
              };
            }
          }
          if (node.type === 'BinaryExpression') {
            const literalBool = (expr) => {
              const inner = unwrap(expr);
              return inner?.type === 'Literal' && typeof inner.value === 'boolean'
                ? inner.value
                : undefined;
            };
            const leftBool = literalBool(node.left);
            const rightBool = literalBool(node.right);
            const leftFlip = pressFlip(node.left);
            const rightFlip = pressFlip(node.right);
            const eq = node.operator === '===' || node.operator === '==';
            const neq = node.operator === '!==' || node.operator === '!=';
            if (eq || neq) {
              if (leftBool !== undefined) {
                const invert = eq ? leftBool === false : leftBool === true;
                return invert
                  ? { activates: rightFlip.deactivates, deactivates: rightFlip.activates }
                  : rightFlip;
              }
              if (rightBool !== undefined) {
                const invert = eq ? rightBool === false : rightBool === true;
                return invert
                  ? { activates: leftFlip.deactivates, deactivates: leftFlip.activates }
                  : leftFlip;
              }
            }
            return {
              activates: leftFlip.activates || rightFlip.activates,
              deactivates: leftFlip.deactivates || rightFlip.deactivates,
            };
          }
          return { activates: false, deactivates: false };
        }

        function isMountedUnderPressedCondition(jsxAttrNode) {
          let current = jsxAttrNode.parent?.parent;
          while (current?.parent) {
            const parent = current.parent;
            if (parent.type === 'JSXFragment') {
              current = parent;
              continue;
            }
            if (parent.type === 'ConditionalExpression') {
              const flip = pressFlip(parent.test);
              if (parent.consequent === current && flip.activates) return true;
              if (parent.alternate === current && flip.deactivates) return true;
              current = parent;
              continue;
            }
            if (parent.type === 'LogicalExpression' && parent.operator === '&&') {
              if (parent.right === current && pressFlip(parent.left).activates) return true;
              current = parent;
              continue;
            }
            break;
          }
          return false;
        }

        function hasFullCornersForEnv(radiusTokens, env, allowActiveRadius) {
          const corners = resolveCornerRadiiForEnv(radiusTokens, env, allowActiveRadius);
          return (
            corners.tl !== null && corners.tr !== null && corners.bl !== null && corners.br !== null
          );
        }

        function findPressedByEnv(tokens, insidePressed) {
          let pressedBg;
          for (const token of tokens) {
            const match = bgExpr.exec(token);
            if (!match) continue;
            const mods = parseTailwindModifiers(match[1]);
            if (!mods) continue;
            if (!insidePressed && !mods.hasActive) continue;
            for (const cell of envCells) {
              if (mods.theme !== 'any' && mods.theme !== cell.theme) continue;
              if (mods.platform !== 'any' && mods.platform !== cell.platform) continue;
              if (!pressedBg) pressedBg = {};
              if (!pressedBg[cell.key]) pressedBg[cell.key] = token;
            }
          }
          return pressedBg;
        }

        function mergePressedBg(left, right) {
          if (!left) return right;
          if (!right) return left;
          return { ...right, ...left };
        }

        const evaluate = createClassNameBranchEvaluator(sourceCode, {
          emptyExtra: undefined,
          evalCond: (condNode) => evalCond(condNode, true),
          extraKey: (pressedBg) =>
            pressedBg ? envCells.map((cell) => (pressedBg[cell.key] ? '1' : '0')).join('') : '0000',
          extractExtra: findPressedByEnv,
          hasExtra: Boolean,
          mergeExtra: mergePressedBg,
          pressFlip,
        });

        return {
          'JSXAttribute[name.name="className"]'(node) {
            const expr =
              node.value?.type === 'JSXExpressionContainer' ? node.value.expression : node.value;
            const allowActiveRadius = elementSupportsActivePseudo(node);
            const mountedUnderPressed = isMountedUnderPressedCondition(node);
            for (const branch of evaluate(expr, new Set(), mountedUnderPressed)) {
              if (!branch.extra) continue;
              for (const cell of envCells) {
                const token = branch.extra[cell.key];
                if (token && !hasFullCornersForEnv(branch.radiusTokens, cell, allowActiveRadius)) {
                  context.report({ node, messageId: 'square', data: { token } });
                  return;
                }
              }
            }
          },
        };
      },
    },
    'no-flattenable-rounded-view': {
      meta: {
        schema: [],
        messages: {
          flattenableRoundedView:
            '[cherry-ui] Rounded <View> can be view-flattened on Android Fabric before toggling a fill, border, shadow, or clip, which drops borderRadius to 0 -> Add collapsable={false} or mount the highlight overlay conditionally -> See packages/ui/src/utils/press-surface.ts.',
        },
      },
      create: noFlattenableRoundedView,
    },
  },
};
