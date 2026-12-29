import { type Program, Visitor } from 'oxc-parser';

const cardComponents = new Set([
  'Analytics',
  'CardContent',
  'ContentList',
  'Drawing',
  'InteractionCard',
]);
const presentation =
  /^(?:align|className|color|emphasis|fit|gap|height|inset|justify|justifyContent|lineHeight|numberOfLines|size|style|textAlign|underline|width|wrap)$|^(?:align|border|flex|font|margin|padding)(?:[A-Z]|$)|(?:ClassName|Color|Gap|Style)$/;
const protocolOptions = /^(?:icon|layout|marker|surface|tone|variant)$/;

// The renderer may forward validated model choices. It must not add its own
// style defaults, including through a nested object or a JSX spread.
export function checkCardAdapter(
  program: Program,
  report: (offset: number, message: string) => void,
) {
  const imports = new Map<string, string>();
  for (const node of program.body) {
    if (
      (node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') &&
      node.source?.value === '@cherrystudio/ui/components' &&
      node.exportKind !== 'type'
    ) {
      report(node.start, 'import named CherryUI card components directly');
    }
    if (
      node.type !== 'ImportDeclaration' ||
      node.source.value !== '@cherrystudio/ui/components' ||
      node.importKind === 'type'
    )
      continue;
    for (const specifier of node.specifiers) {
      if (specifier.type === 'ImportSpecifier' && specifier.importKind === 'type') continue;
      if (
        specifier.type === 'ImportSpecifier' &&
        specifier.imported.type === 'Identifier' &&
        cardComponents.has(specifier.imported.name)
      ) {
        imports.set(specifier.local.name, specifier.imported.name);
      } else {
        report(specifier.start, 'compose card UI inside CherryUI');
      }
    }
  }

  function checkProp(name: string, start: number, value?: string) {
    if (
      presentation.test(name) ||
      (protocolOptions.test(name) &&
        !['Identifier', 'MemberExpression', 'ChainExpression'].includes(value ?? ''))
    ) {
      report(start, `move ${name} into the CherryUI card component`);
    }
  }

  new Visitor({
    JSXOpeningElement({ name }) {
      if (name.type !== 'JSXMemberExpression' || name.object.type !== 'JSXIdentifier') return;
      const family = imports.get(name.object.name);
      const member = name.property.name;
      if (
        (family === 'Analytics' && member !== 'Table' && member !== 'Metric') ||
        (family === 'InteractionCard' && member !== 'Inline') ||
        family === 'ContentList'
      )
        report(name.start, `compose ${family}.${member} inside CherryUI`);
    },
    JSXSpreadAttribute(node) {
      report(node.start, 'pass card data explicitly instead of spreading props');
    },
    JSXAttribute({ name, start, value }) {
      if (name.type !== 'JSXIdentifier') return;
      const input = value?.type === 'JSXExpressionContainer' ? value.expression : value;
      if (name.name === 'flow' && !(input?.type === 'Identifier' && input.name === 'props')) {
        report(start, 'forward the validated Row props unchanged');
      }
      checkProp(name.name, start, input?.type);
    },
    ObjectExpression({ properties }) {
      for (const prop of properties) {
        if (prop.type === 'SpreadElement') continue;
        const { key } = prop;
        if (key.type === 'Identifier' && !prop.computed)
          checkProp(key.name, key.start, prop.value.type);
        if (key.type === 'Literal' && typeof key.value === 'string')
          checkProp(key.value, key.start, prop.value.type);
      }
    },
  }).visit(program);
}
