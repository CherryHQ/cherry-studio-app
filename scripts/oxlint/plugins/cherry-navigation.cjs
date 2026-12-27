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

const NAVIGATOR_IMPORT_SOURCES = new Set([
  'expo-router',
  'expo-router/drawer',
  'expo-router/stack',
  'expo-router/tabs',
]);
const DEFAULT_NAVIGATOR_BY_SOURCE = new Map([
  ['expo-router/drawer', 'Drawer'],
  ['expo-router/stack', 'Stack'],
  ['expo-router/tabs', 'Tabs'],
]);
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

function collectReturnStatements(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  ) {
    return out;
  }
  if (node.type === 'ReturnStatement') {
    if (node.argument) out.push(node);
    return out;
  }
  switch (node.type) {
    case 'BlockStatement':
      for (const stmt of node.body ?? []) collectReturnStatements(stmt, out);
      break;
    case 'IfStatement':
      collectReturnStatements(node.consequent, out);
      collectReturnStatements(node.alternate, out);
      break;
    case 'SwitchStatement':
      for (const switchCase of node.cases ?? []) collectReturnStatements(switchCase, out);
      break;
    case 'SwitchCase':
      for (const stmt of node.consequent ?? []) collectReturnStatements(stmt, out);
      break;
    case 'TryStatement':
      collectReturnStatements(node.block, out);
      collectReturnStatements(node.handler, out);
      collectReturnStatements(node.finalizer, out);
      break;
    case 'CatchClause':
    case 'LabeledStatement':
    case 'ForStatement':
    case 'ForInStatement':
    case 'ForOfStatement':
    case 'WhileStatement':
    case 'DoWhileStatement':
      collectReturnStatements(node.body, out);
      break;
  }
  return out;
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
      for (const stmt of collectReturnStatements(current.body)) {
        collectOptionObjects(sourceCode, stmt.argument, out, seenVars, seenObjs);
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
    if (calleeName === 'useModuleStackOptions') {
      for (const argument of current.arguments) {
        collectOptionObjects(sourceCode, argument, out, seenVars, seenObjs);
      }
    } else if (MEMO_HOOK_NAMES.has(calleeName)) {
      collectOptionObjects(sourceCode, current.arguments[0], out, seenVars, seenObjs);
    }
  }

  return out;
}

function collectEffectiveAttrExprsFromSpread(sourceCode, node, attrName, seenVars = new Set()) {
  const current = unwrap(node);
  if (!current) return { exprs: [], alwaysPresent: false };

  if (current.type === 'Identifier') {
    const { variable, init } = resolveLocalInit(sourceCode, current);
    if (!variable || seenVars.has(variable) || !init) {
      return { exprs: [], alwaysPresent: false };
    }
    seenVars.add(variable);
    try {
      return collectEffectiveAttrExprsFromSpread(sourceCode, init, attrName, seenVars);
    } finally {
      seenVars.delete(variable);
    }
  }

  if (current.type === 'ObjectExpression') {
    let exprs = [];
    let alwaysPresent = false;
    for (const prop of current.properties) {
      if (prop.type === 'SpreadElement') {
        const nested = collectEffectiveAttrExprsFromSpread(
          sourceCode,
          prop.argument,
          attrName,
          seenVars,
        );
        if (nested.alwaysPresent) {
          exprs = nested.exprs;
          alwaysPresent = true;
        } else if (nested.exprs.length > 0) {
          exprs = [...exprs, ...nested.exprs];
        }
        continue;
      }
      if (keyName(prop) === attrName) {
        exprs = [prop.value];
        alwaysPresent = true;
      }
    }
    return { exprs, alwaysPresent };
  }

  if (current.type === 'ConditionalExpression') {
    const cons = collectEffectiveAttrExprsFromSpread(
      sourceCode,
      current.consequent,
      attrName,
      seenVars,
    );
    const alt = collectEffectiveAttrExprsFromSpread(
      sourceCode,
      current.alternate,
      attrName,
      seenVars,
    );
    return {
      exprs: [...cons.exprs, ...alt.exprs],
      alwaysPresent: cons.alwaysPresent && alt.alwaysPresent,
    };
  }

  if (current.type === 'LogicalExpression') {
    const right = collectEffectiveAttrExprsFromSpread(
      sourceCode,
      current.right,
      attrName,
      seenVars,
    );
    return { exprs: right.exprs, alwaysPresent: false };
  }

  return { exprs: [], alwaysPresent: false };
}

function resolveEffectiveJsxAttr(sourceCode, openingElement, attrName) {
  let effective = { node: openingElement, exprs: [], found: false };
  for (const attr of openingElement.attributes ?? []) {
    if (attr.type === 'JSXAttribute' && attr.name?.name === attrName) {
      const expr =
        attr.value?.type === 'JSXExpressionContainer' ? attr.value.expression : undefined;
      effective = { node: attr, exprs: expr ? [expr] : [], found: Boolean(expr) };
      continue;
    }
    if (attr.type === 'JSXSpreadAttribute') {
      const spread = collectEffectiveAttrExprsFromSpread(sourceCode, attr.argument, attrName);
      if (spread.alwaysPresent) {
        effective = { node: attr, exprs: spread.exprs, found: spread.exprs.length > 0 };
      } else if (spread.exprs.length > 0) {
        effective = {
          node: attr,
          exprs: [...effective.exprs, ...spread.exprs],
          found: true,
        };
      }
    }
  }
  return effective.found ? effective : undefined;
}

function resolveObjectPropOverride(sourceCode, node, propName, seenVars = new Set()) {
  const current = unwrap(node);
  if (!current || !propName) return { overridden: false };

  if (current.type === 'Identifier') {
    const { variable, init } = resolveLocalInit(sourceCode, current);
    if (!variable || seenVars.has(variable) || !init) return { overridden: false };
    seenVars.add(variable);
    try {
      return resolveObjectPropOverride(sourceCode, init, propName, seenVars);
    } finally {
      seenVars.delete(variable);
    }
  }

  if (current.type !== 'ObjectExpression') return { overridden: false };

  let result = { overridden: false };
  for (const prop of current.properties) {
    if (prop.type === 'SpreadElement') {
      result = { overridden: false };
    } else if (keyName(prop) === propName) {
      result = { overridden: true, value: prop.value };
    }
  }
  return result;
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

const STACK_APPEARANCE_HOOKS = new Set(['useStackAppearance']);
const DRAWER_APPEARANCE_HOOKS = new Set(['useDrawerAppearance', 'useSidebarDrawerScreenOptions']);

function isCallToAny(node, names) {
  return (
    node?.type === 'CallExpression' &&
    node.callee?.type === 'Identifier' &&
    names.has(node.callee.name)
  );
}

function getImportedBindings(program) {
  const navigators = new Map();
  const nonNavigatorImports = new Set();
  const useNavigationNames = new Set(['useNavigation']);
  for (const stmt of program.body) {
    if (stmt.type !== 'ImportDeclaration') continue;
    const source = stmt.source?.value;
    if (NAVIGATOR_IMPORT_SOURCES.has(source)) {
      const defaultKind = DEFAULT_NAVIGATOR_BY_SOURCE.get(source);
      for (const spec of stmt.specifiers ?? []) {
        if (spec.type === 'ImportSpecifier' && NAVIGATOR_IMPORT_NAMES.has(spec.imported?.name)) {
          navigators.set(spec.local.name, spec.imported.name);
        } else if (spec.type === 'ImportDefaultSpecifier' && defaultKind) {
          navigators.set(spec.local.name, defaultKind);
        }
      }
    } else {
      for (const spec of stmt.specifiers ?? []) {
        if (spec.local?.name) nonNavigatorImports.add(spec.local.name);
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
  return { navigators, nonNavigatorImports, useNavigationNames };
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

function resolveLayoutNavigatorKind(name, importedNavigators, nonNavigatorImports) {
  if (!name) return undefined;
  if (importedNavigators.has(name)) return importedNavigators.get(name);
  if (nonNavigatorImports.has(name)) return undefined;
  return NAVIGATOR_IMPORT_NAMES.has(name) ? name : undefined;
}

function resolveNavigatorTargetAttr(name, importedNavigators, nonNavigatorImports) {
  if (!name) return undefined;
  if (resolveLayoutNavigatorKind(name, importedNavigators, nonNavigatorImports)) {
    return 'screenOptions';
  }
  if (name.endsWith('.Screen')) {
    const owner = name.slice(0, -'.Screen'.length);
    return owner && !nonNavigatorImports.has(owner) ? 'options' : undefined;
  }
  return undefined;
}

function resolveLayoutScreenOwnerKind(name, importedNavigators, nonNavigatorImports) {
  if (!name?.endsWith('.Screen')) return undefined;
  const owner = name.slice(0, -'.Screen'.length);
  return resolveLayoutNavigatorKind(owner, importedNavigators, nonNavigatorImports);
}

function findDestructuredPropertyKey(pattern, localName) {
  if (pattern?.type !== 'ObjectPattern') return undefined;
  for (const prop of pattern.properties ?? []) {
    if (prop.type !== 'Property') continue;
    const target = prop.value?.type === 'AssignmentPattern' ? prop.value.left : prop.value;
    if (target?.type === 'Identifier' && target.name === localName) {
      return keyName(prop);
    }
  }
  return undefined;
}

function tracesToAppearance(
  sourceCode,
  node,
  allowedHooks,
  allowCrossTabWrapper,
  requiredProp = null,
  seenVars = new Set(),
) {
  const current = unwrap(node);
  if (!current) return false;

  if (isCallToAny(current, allowedHooks)) return requiredProp === null;

  if (current.type === 'Identifier') {
    const variable = findVariable(sourceCode, current);
    if (!variable || seenVars.has(variable)) return false;
    const def = variable.defs?.[0];
    if (def?.type !== 'Variable' || !def.node?.init) return false;
    seenVars.add(variable);
    try {
      if (def.node.id?.type === 'ObjectPattern') {
        const destructuredKey = findDestructuredPropertyKey(def.node.id, current.name);
        if (!destructuredKey) return false;
        if (requiredProp !== null && destructuredKey !== requiredProp) return false;
        const override = resolveObjectPropOverride(sourceCode, def.node.init, destructuredKey);
        if (override.overridden) {
          return tracesToAppearance(
            sourceCode,
            override.value,
            allowedHooks,
            allowCrossTabWrapper,
            null,
            seenVars,
          );
        }
        return tracesToAppearance(
          sourceCode,
          def.node.init,
          allowedHooks,
          allowCrossTabWrapper,
          null,
          seenVars,
        );
      }
      return tracesToAppearance(
        sourceCode,
        def.node.init,
        allowedHooks,
        allowCrossTabWrapper,
        requiredProp,
        seenVars,
      );
    } finally {
      seenVars.delete(variable);
    }
  }

  if (current.type === 'MemberExpression') {
    const propName = !current.computed
      ? current.property?.name
      : current.property?.type === 'Literal'
        ? String(current.property.value)
        : undefined;
    const override = resolveObjectPropOverride(sourceCode, current.object, propName);
    if (requiredProp !== null) {
      if (propName !== requiredProp) return false;
      if (override.overridden) {
        return tracesToAppearance(
          sourceCode,
          override.value,
          allowedHooks,
          allowCrossTabWrapper,
          null,
          seenVars,
        );
      }
      return tracesToAppearance(
        sourceCode,
        current.object,
        allowedHooks,
        allowCrossTabWrapper,
        null,
        seenVars,
      );
    }
    if (override.overridden) {
      return tracesToAppearance(
        sourceCode,
        override.value,
        allowedHooks,
        allowCrossTabWrapper,
        null,
        seenVars,
      );
    }
    return tracesToAppearance(
      sourceCode,
      current.object,
      allowedHooks,
      allowCrossTabWrapper,
      null,
      seenVars,
    );
  }

  if (current.type === 'ObjectExpression') {
    if (requiredProp !== null) return false;
    return current.properties.some(
      (prop) =>
        prop.type === 'SpreadElement' &&
        tracesToAppearance(
          sourceCode,
          prop.argument,
          allowedHooks,
          allowCrossTabWrapper,
          null,
          seenVars,
        ),
    );
  }

  if (current.type === 'ConditionalExpression') {
    return (
      tracesToAppearance(
        sourceCode,
        current.consequent,
        allowedHooks,
        allowCrossTabWrapper,
        requiredProp,
        seenVars,
      ) &&
      tracesToAppearance(
        sourceCode,
        current.alternate,
        allowedHooks,
        allowCrossTabWrapper,
        requiredProp,
        seenVars,
      )
    );
  }

  if (current.type === 'CallExpression') {
    const calleeName = current.callee?.type === 'Identifier' ? current.callee.name : undefined;
    if (MEMO_HOOK_NAMES.has(calleeName) && current.arguments[0]) {
      return tracesToAppearance(
        sourceCode,
        current.arguments[0],
        allowedHooks,
        allowCrossTabWrapper,
        requiredProp,
        seenVars,
      );
    }
    if (
      allowCrossTabWrapper &&
      calleeName === 'useModuleStackOptions' &&
      current.arguments.length
    ) {
      return current.arguments.every((argument) =>
        tracesToAppearance(
          sourceCode,
          argument,
          allowedHooks,
          allowCrossTabWrapper,
          requiredProp,
          seenVars,
        ),
      );
    }
    if (current.callee?.type === 'MemberExpression') {
      return tracesToAppearance(
        sourceCode,
        current.callee.object,
        allowedHooks,
        allowCrossTabWrapper,
        requiredProp,
        seenVars,
      );
    }
    if (calleeName) {
      return tracesToAppearance(
        sourceCode,
        current.callee,
        allowedHooks,
        allowCrossTabWrapper,
        requiredProp,
        seenVars,
      );
    }
  }

  if (current.type === 'ArrowFunctionExpression' || current.type === 'FunctionExpression') {
    if (current.body?.type === 'BlockStatement') {
      const returns = collectReturnStatements(current.body);
      return (
        returns.length > 0 &&
        returns.every((stmt) =>
          tracesToAppearance(
            sourceCode,
            stmt.argument,
            allowedHooks,
            allowCrossTabWrapper,
            requiredProp,
            seenVars,
          ),
        )
      );
    }
    return tracesToAppearance(
      sourceCode,
      current.body,
      allowedHooks,
      allowCrossTabWrapper,
      requiredProp,
      seenVars,
    );
  }

  return false;
}

// /paintings and /files also identify Data API reads. Only treat them as
// destinations when passed to navigation or used as a route object.
function isHrefPosition(node) {
  let parent = node.parent;
  while (
    [
      'BinaryExpression',
      'ConditionalExpression',
      'LogicalExpression',
      'TSAsExpression',
      'JSXExpressionContainer',
    ].includes(parent?.type)
  ) {
    parent = parent.parent;
  }
  if (parent?.type === 'JSXAttribute') return parent.name.name === 'href';
  if (parent?.type === 'Property')
    return ['href', 'pathname', 'returnTo'].includes(keyName(parent));
  if (parent?.type !== 'CallExpression') return false;
  const callee = parent.callee;
  return (
    callee.type === 'MemberExpression' &&
    ['push', 'replace', 'navigate', 'dismissTo'].includes(
      callee.property.name ?? callee.property.value,
    )
  );
}

function destinationVisitors(context) {
  function check(node, path) {
    if (typeof path !== 'string') return;
    const route = path.split(/[?#]/, 1)[0];
    const owned =
      /^\/(?:agents\/(?:new|[^/]+\/edit)|onboarding\/connection|(?:settings\/provider|settings\/device-connections|devices)\/.*|files\/\[fileEntryId\])$/.test(
        route,
      ) ||
      path.startsWith('/paintings?') ||
      ((/^\/(?:paintings|files\/[^/]*)$/.test(route) ||
        /^:param\/(?:scan|pair|\[connectionId\])$/.test(route) ||
        (route === ':param/:param' && node.expressions?.[0]?.name === 'baseRoute')) &&
        isHrefPosition(node));
    if (owned) {
      context.report({
        node,
        message:
          '[cherry-navigation] Use destinations from appShell/navigation/destinations for this route.',
      });
    }
  }
  return {
    Literal(node) {
      check(node, node.value);
    },
    TemplateLiteral(node) {
      check(node, node.quasis.map((part) => part.value.cooked).join(':param'));
    },
  };
}

module.exports = {
  meta: { name: 'cherry-navigation' },
  rules: {
    'no-raw-destination': {
      meta: { schema: [] },
      create: destinationVisitors,
    },
    'no-raw-route-transition': {
      meta: { schema: [] },
      create(context) {
        const { sourceCode } = context;
        const {
          navigators: importedNavigators,
          nonNavigatorImports,
          useNavigationNames,
        } = getImportedBindings(sourceCode.ast);
        const reportedNodes = new Set();
        const message =
          "[cherry-navigation] Do not set raw route option '{{key}}' directly. Use useStackAppearance() (e.g. appearance.moduleStack, appearance.detail, appearance.hidden, appearance.instant) or routeOptions (authLock, mediaViewerMode, headerVisibility) from '@cherrystudio/ui/layout' — see docs/references/navigation-and-insets.md.";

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
            const targetAttr = resolveNavigatorTargetAttr(
              name,
              importedNavigators,
              nonNavigatorImports,
            );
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
        const { navigators: importedNavigators, nonNavigatorImports } = getImportedBindings(
          sourceCode.ast,
        );
        return {
          JSXOpeningElement(node) {
            const name = jsxElementName(node.name);
            const navigatorKind = resolveLayoutNavigatorKind(
              name,
              importedNavigators,
              nonNavigatorImports,
            );
            if (navigatorKind) {
              const allowedHooks =
                navigatorKind === 'Drawer' ? DRAWER_APPEARANCE_HOOKS : STACK_APPEARANCE_HOOKS;
              const allowCrossTabWrapper = navigatorKind === 'Stack';
              const requiredProp = navigatorKind === 'Tabs' ? 'tabs' : null;
              const expectedSource =
                navigatorKind === 'Drawer'
                  ? 'useDrawerAppearance() or useSidebarDrawerScreenOptions()'
                  : navigatorKind === 'Tabs'
                    ? 'useStackAppearance().tabs'
                    : 'useStackAppearance() (or useModuleStackOptions(appearance.*))';
              const screenOptions = resolveEffectiveJsxAttr(sourceCode, node, 'screenOptions');
              if (!screenOptions?.found || screenOptions.exprs.length === 0) {
                context.report({
                  node,
                  message: `[cherry-navigation] Every <${navigatorKind}> in _layout.tsx must pass screenOptions from ${expectedSource} — see docs/references/navigation-and-insets.md.`,
                });
                return;
              }
              if (
                !screenOptions.exprs.every((expr) =>
                  tracesToAppearance(
                    sourceCode,
                    expr,
                    allowedHooks,
                    allowCrossTabWrapper,
                    requiredProp,
                  ),
                )
              ) {
                context.report({
                  node: screenOptions.node,
                  message: `[cherry-navigation] <${navigatorKind} screenOptions> in _layout.tsx must derive from ${expectedSource} — see docs/references/navigation-and-insets.md.`,
                });
              }
              return;
            }
            if (resolveLayoutScreenOwnerKind(name, importedNavigators, nonNavigatorImports)) {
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
                          "[cherry-navigation] Do not set raw 'headerShown' in _layout.tsx. Use appearance.hidden, appearance.instant, or routeOptions.headerVisibility(...) from '@cherrystudio/ui/layout' — see docs/references/navigation-and-insets.md.",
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
