const FORBIDDEN_ROUTE_TRANSITION_KEYS = new Set([
  'animation',
  'animationDuration',
  'animationMatchesGesture',
  'animationTypeForReplace',
  'customAnimationOnGesture',
  'fullScreenGestureEnabled',
  'fullScreenGestureShadowEnabled',
  'gestureDirection',
  'gestureEnabled',
  'gestureResponseDistance',
  'presentation',
  'sheetAllowedDetents',
  'sheetCornerRadius',
  'sheetElevation',
  'sheetExpandsWhenScrolledToEdge',
  'sheetGrabberVisible',
  'sheetInitialDetentIndex',
  'sheetLargestUndimmedDetentIndex',
  'sheetResizeAnimationEnabled',
  'sheetShouldOverflowTopInset',
  'swipeEnabled',
]);

const NAVIGATOR_IMPORT_SOURCES = new Set(['expo-router', 'expo-router/drawer']);
const NAVIGATOR_IMPORT_NAMES = new Set(['Stack', 'Tabs', 'Drawer']);
const USE_NAVIGATION_IMPORT_SOURCES = new Set([
  'expo-router',
  'expo-router/react-navigation',
  '@react-navigation/native',
]);
const MEMO_HOOK_NAMES = new Set(['useMemo', 'useCallback']);

function keyName(node) {
  if (!node || node.type !== 'Property') return undefined;
  if (node.computed) return node.key?.type === 'Literal' ? String(node.key.value) : undefined;
  if (node.key?.type === 'Identifier') return node.key.name;
  if (node.key?.type === 'Literal') return String(node.key.value);
  return undefined;
}

function unwrap(node) {
  while (
    node &&
    (node.type === 'TSAsExpression' ||
      node.type === 'TSSatisfiesExpression' ||
      node.type === 'ParenthesizedExpression')
  ) {
    node = node.expression;
  }
  return node;
}

function jsxElementName(nameNode) {
  if (!nameNode) return undefined;
  if (nameNode.type === 'JSXIdentifier') return nameNode.name;
  if (nameNode.type === 'JSXMemberExpression') {
    const objectName = jsxElementName(nameNode.object);
    const propName = jsxElementName(nameNode.property);
    return objectName && propName ? `${objectName}.${propName}` : undefined;
  }
  return undefined;
}

function getJsxAttribute(openingElement, attrName) {
  return openingElement.attributes?.find(
    (attr) => attr.type === 'JSXAttribute' && attr.name?.name === attrName,
  );
}

function findVariable(sourceCode, identifierNode) {
  if (identifierNode?.type !== 'Identifier') return undefined;
  try {
    for (let scope = sourceCode.getScope(identifierNode); scope; scope = scope.upper) {
      const variable = scope.set.get(identifierNode.name);
      if (variable) return variable;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function resolveLocalInit(sourceCode, identifierNode) {
  const variable = findVariable(sourceCode, identifierNode);
  const def = variable?.defs?.[0];
  if (def?.type === 'Variable' && def.parent?.kind === 'const' && def.node?.init) {
    return { variable, init: unwrap(def.node.init) };
  }
  return { variable, init: undefined };
}

function collectOptionObjects(
  sourceCode,
  node,
  out = [],
  seenVars = new Set(),
  seenObjs = new Set(),
) {
  const current = unwrap(node);
  if (!current) return out;

  if (current.type === 'Identifier') {
    const { variable, init } = resolveLocalInit(sourceCode, current);
    if (!variable || seenVars.has(variable) || !init) return out;
    seenVars.add(variable);
    try {
      collectOptionObjects(sourceCode, init, out, seenVars, seenObjs);
    } finally {
      seenVars.delete(variable);
    }
    return out;
  }

  if (current.type === 'ObjectExpression') {
    if (!seenObjs.has(current)) {
      seenObjs.add(current);
      out.push(current);
      for (const prop of current.properties) {
        if (prop.type === 'SpreadElement') {
          collectOptionObjects(sourceCode, prop.argument, out, seenVars, seenObjs);
        }
      }
    }
    return out;
  }

  if (current.type === 'ConditionalExpression') {
    collectOptionObjects(sourceCode, current.consequent, out, seenVars, seenObjs);
    collectOptionObjects(sourceCode, current.alternate, out, seenVars, seenObjs);
    return out;
  }

  if (current.type === 'LogicalExpression') {
    collectOptionObjects(sourceCode, current.right, out, seenVars, seenObjs);
    return out;
  }

  if (current.type === 'ArrowFunctionExpression' || current.type === 'FunctionExpression') {
    if (current.body?.type === 'BlockStatement') {
      for (const stmt of current.body.body) {
        if (stmt.type === 'ReturnStatement' && stmt.argument) {
          collectOptionObjects(sourceCode, stmt.argument, out, seenVars, seenObjs);
        }
      }
    } else {
      collectOptionObjects(sourceCode, current.body, out, seenVars, seenObjs);
    }
    return out;
  }

  if (current.type === 'CallExpression' && current.arguments.length > 0) {
    const calleeName =
      current.callee?.type === 'Identifier'
        ? current.callee.name
        : current.callee?.type === 'MemberExpression' && !current.callee.computed
          ? current.callee.property?.name
          : undefined;
    if (calleeName === 'withCrossTabStackOptions' || MEMO_HOOK_NAMES.has(calleeName)) {
      collectOptionObjects(sourceCode, current.arguments[0], out, seenVars, seenObjs);
    }
  }

  return out;
}

function collectSpreadTargetOptions(sourceCode, openingElement, targetAttr) {
  const exprs = [];
  for (const attr of openingElement.attributes ?? []) {
    if (attr.type !== 'JSXSpreadAttribute') continue;
    for (const obj of collectOptionObjects(sourceCode, attr.argument)) {
      for (const prop of obj.properties) {
        if (prop.type === 'Property' && keyName(prop) === targetAttr) {
          exprs.push(prop.value);
        }
      }
    }
  }
  return exprs;
}

function checkObjectForForbiddenKeys(context, objectNode, message) {
  for (const prop of objectNode.properties) {
    if (prop.type === 'SpreadElement') continue;
    const name = keyName(prop);
    if (name && FORBIDDEN_ROUTE_TRANSITION_KEYS.has(name)) {
      context.report({
        node: prop,
        message: message.replace('{{key}}', name),
      });
    }
  }
}

function isCallTo(node, name) {
  return (
    node?.type === 'CallExpression' &&
    node.callee?.type === 'Identifier' &&
    node.callee.name === name
  );
}

function isCallToAny(node, names) {
  return (
    node?.type === 'CallExpression' &&
    node.callee?.type === 'Identifier' &&
    names.has(node.callee.name)
  );
}

function getImportedBindings(program) {
  const navigators = new Map();
  const useNavigationNames = new Set(['useNavigation']);
  for (const stmt of program.body) {
    if (stmt.type !== 'ImportDeclaration') continue;
    const source = stmt.source?.value;
    if (NAVIGATOR_IMPORT_SOURCES.has(source)) {
      for (const spec of stmt.specifiers ?? []) {
        if (spec.type === 'ImportSpecifier' && NAVIGATOR_IMPORT_NAMES.has(spec.imported?.name)) {
          navigators.set(spec.local.name, spec.imported.name);
        }
      }
    }
    if (USE_NAVIGATION_IMPORT_SOURCES.has(source)) {
      for (const spec of stmt.specifiers ?? []) {
        if (spec.type === 'ImportSpecifier' && spec.imported?.name === 'useNavigation') {
          useNavigationNames.add(spec.local.name);
        }
      }
    }
  }
  return { navigators, useNavigationNames };
}

function isNavigationReceiver(sourceCode, receiverNode, useNavigationNames, seenVars = new Set()) {
  const receiver = unwrap(receiverNode);
  if (!receiver) return false;

  if (receiver.type === 'Identifier') {
    if (receiver.name === 'navigation') return true;
    const { variable, init } = resolveLocalInit(sourceCode, receiver);
    if (!variable || seenVars.has(variable) || !init) return false;
    seenVars.add(variable);
    try {
      return isNavigationReceiver(sourceCode, init, useNavigationNames, seenVars);
    } finally {
      seenVars.delete(variable);
    }
  }

  if (
    receiver.type === 'CallExpression' &&
    receiver.callee?.type === 'MemberExpression' &&
    !receiver.callee.computed &&
    receiver.callee.property?.name === 'getParent'
  ) {
    return isNavigationReceiver(sourceCode, receiver.callee.object, useNavigationNames, seenVars);
  }

  return isCallToAny(receiver, useNavigationNames);
}

function resolveNavigatorTargetAttr(name, importedNavigators) {
  if (!name) return undefined;
  if (NAVIGATOR_IMPORT_NAMES.has(name) || importedNavigators.has(name)) {
    return 'screenOptions';
  }
  if (name.endsWith('.Screen')) {
    return 'options';
  }
  return undefined;
}

function isStackElement(name, importedNavigators) {
  return name === 'Stack' || importedNavigators.get(name) === 'Stack';
}

function isStackScreenElement(name, importedNavigators) {
  if (!name?.endsWith('.Screen')) return false;
  const owner = name.slice(0, -'.Screen'.length);
  return owner === 'Stack' || importedNavigators.get(owner) === 'Stack';
}

function tracesToStackAppearance(sourceCode, node, seenVars = new Set()) {
  const current = unwrap(node);
  if (!current) return false;

  if (isCallTo(current, 'useStackAppearance')) return true;

  if (current.type === 'Identifier') {
    const variable = findVariable(sourceCode, current);
    if (!variable || seenVars.has(variable)) return false;
    const def = variable.defs?.[0];
    if (def?.type !== 'Variable' || !def.node?.init) return false;
    seenVars.add(variable);
    try {
      return tracesToStackAppearance(sourceCode, def.node.init, seenVars);
    } finally {
      seenVars.delete(variable);
    }
  }

  if (current.type === 'MemberExpression') {
    return tracesToStackAppearance(sourceCode, current.object, seenVars);
  }

  if (current.type === 'ObjectExpression') {
    return current.properties.some(
      (prop) =>
        prop.type === 'SpreadElement' &&
        tracesToStackAppearance(sourceCode, prop.argument, seenVars),
    );
  }

  if (current.type === 'ConditionalExpression') {
    return (
      tracesToStackAppearance(sourceCode, current.consequent, seenVars) &&
      tracesToStackAppearance(sourceCode, current.alternate, seenVars)
    );
  }

  if (current.type === 'CallExpression') {
    const calleeName = current.callee?.type === 'Identifier' ? current.callee.name : undefined;
    if (calleeName === 'useMemo' && current.arguments[0]) {
      return tracesToStackAppearance(sourceCode, current.arguments[0], seenVars);
    }
    if (calleeName === 'withCrossTabStackOptions' && current.arguments[0]) {
      return tracesToStackAppearance(sourceCode, current.arguments[0], seenVars);
    }
    if (current.callee?.type === 'MemberExpression') {
      return tracesToStackAppearance(sourceCode, current.callee.object, seenVars);
    }
    if (calleeName) {
      return tracesToStackAppearance(sourceCode, current.callee, seenVars);
    }
  }

  if (current.type === 'ArrowFunctionExpression' || current.type === 'FunctionExpression') {
    if (current.body?.type === 'BlockStatement') {
      const returns = current.body.body.filter(
        (stmt) => stmt.type === 'ReturnStatement' && stmt.argument,
      );
      return (
        returns.length > 0 &&
        returns.every((stmt) => tracesToStackAppearance(sourceCode, stmt.argument, seenVars))
      );
    }
    return tracesToStackAppearance(sourceCode, current.body, seenVars);
  }

  return false;
}

module.exports = {
  meta: { name: 'cherry-navigation' },
  rules: {
    'no-raw-route-transition': {
      meta: { schema: [] },
      create(context) {
        const { sourceCode } = context;
        const { navigators: importedNavigators, useNavigationNames } = getImportedBindings(
          sourceCode.ast,
        );
        const reportedNodes = new Set();
        const message =
          "[cherry-navigation] Do not set raw route option '{{key}}' directly. Use useStackAppearance() or routeOptions from '@cherrystudio/ui/layout' so transitions, gestures, and Reduce Motion stay unified.";

        const reportObjects = (expr) => {
          for (const obj of collectOptionObjects(sourceCode, expr)) {
            if (reportedNodes.has(obj)) continue;
            reportedNodes.add(obj);
            checkObjectForForbiddenKeys(context, obj, message);
          }
        };

        return {
          JSXOpeningElement(node) {
            const name = jsxElementName(node.name);
            const targetAttr = resolveNavigatorTargetAttr(name, importedNavigators);
            if (!targetAttr) return;
            const attr = getJsxAttribute(node, targetAttr);
            if (attr?.value?.type === 'JSXExpressionContainer') {
              reportObjects(attr.value.expression);
            }
            for (const spreadExpr of collectSpreadTargetOptions(sourceCode, node, targetAttr)) {
              reportObjects(spreadExpr);
            }
          },
          CallExpression(node) {
            if (
              node.callee?.type !== 'MemberExpression' ||
              node.callee.computed ||
              node.callee.property?.name !== 'setOptions' ||
              node.arguments.length === 0
            ) {
              return;
            }
            if (!isNavigationReceiver(sourceCode, node.callee.object, useNavigationNames)) return;
            reportObjects(node.arguments[0]);
          },
        };
      },
    },
    'require-layout-appearance': {
      meta: { schema: [] },
      create(context) {
        const { sourceCode } = context;
        const { navigators: importedNavigators } = getImportedBindings(sourceCode.ast);
        return {
          JSXOpeningElement(node) {
            const name = jsxElementName(node.name);
            if (isStackElement(name, importedNavigators)) {
              const screenOptions = getJsxAttribute(node, 'screenOptions');
              if (!screenOptions || screenOptions.value?.type !== 'JSXExpressionContainer') {
                context.report({
                  node,
                  message:
                    '[cherry-navigation] Every <Stack> in _layout.tsx must pass screenOptions from useStackAppearance() (or withCrossTabStackOptions(appearance.*)).',
                });
                return;
              }
              if (!tracesToStackAppearance(sourceCode, screenOptions.value.expression)) {
                context.report({
                  node: screenOptions,
                  message:
                    "[cherry-navigation] <Stack screenOptions> in _layout.tsx must derive from useStackAppearance() in '@cherrystudio/ui/layout'.",
                });
              }
              return;
            }
            if (isStackScreenElement(name, importedNavigators)) {
              const exprs = [];
              const optionsAttr = getJsxAttribute(node, 'options');
              if (optionsAttr?.value?.type === 'JSXExpressionContainer') {
                exprs.push(optionsAttr.value.expression);
              }
              exprs.push(...collectSpreadTargetOptions(sourceCode, node, 'options'));
              for (const expr of exprs) {
                for (const obj of collectOptionObjects(sourceCode, expr)) {
                  for (const prop of obj.properties) {
                    if (prop.type === 'SpreadElement') continue;
                    if (keyName(prop) === 'headerShown') {
                      context.report({
                        node: prop,
                        message:
                          "[cherry-navigation] Do not set raw 'headerShown' in _layout.tsx. Use appearance.hidden, appearance.instant, or routeOptions.headerVisibility(...) from '@cherrystudio/ui/layout'.",
                      });
                    }
                  }
                }
              }
            }
          },
        };
      },
    },
  },
};
