import { DOMParser, type Element } from '@xmldom/xmldom';

import { decodeManagedUtf8 } from './utf8Text';

export const SVG_MEDIA_TYPE = 'image/svg+xml';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const XMLNS_NAMESPACE = 'http://www.w3.org/2000/xmlns/';
const MAX_SVG_BYTES = 512 * 1024;
const MAX_ELEMENTS = 4096;
const MAX_DEPTH = 64;
const STATIC_ELEMENTS = new Set(
  'svg g defs title desc path rect circle ellipse line polyline polygon text tspan linearGradient radialGradient stop clipPath'.split(
    ' ',
  ),
);
const PRESENTATION_ATTRIBUTES = new Set(
  'fill fill-opacity fill-rule stroke stroke-opacity stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset clip-path clip-rule opacity color stop-color stop-opacity font-family font-size font-style font-weight text-anchor dominant-baseline visibility display vector-effect'.split(
    ' ',
  ),
);
const GEOMETRY_ATTRIBUTES = new Set(
  'id class version viewBox preserveAspectRatio width height x y x1 x2 y1 y2 cx cy r rx ry fx fy fr dx dy d points transform gradientTransform gradientUnits spreadMethod offset clipPathUnits role focusable aria-hidden aria-label aria-labelledby aria-describedby'.split(
    ' ',
  ),
);
const LOCAL_REFERENCE = /^url\(\s*#([\w.-]+)\s*\)$/i;
const NUMERIC_FUNCTION =
  /\b(?:matrix|translate|scale|rotate|skewX|skewY|rgb|rgba|hsl|hsla)\([\d.eE,+%\s-]+\)/gi;

/** Admit static graphics as original bytes, including when the file is later shared or opened. */
export function isStaticDownloadedSvg(bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.length > MAX_SVG_BYTES) return false;
  try {
    const text = decodeManagedUtf8(bytes, MAX_SVG_BYTES).text.trimStart();
    if (!text.startsWith('<') || /<!DOCTYPE|<!ENTITY/i.test(text)) return false;
    const document = new DOMParser({
      onError: () => {
        throw new Error('Invalid SVG XML.');
      },
    }).parseFromString(text, 'application/xml');
    const root = document.documentElement;
    if (root?.tagName !== 'svg' || root.namespaceURI !== SVG_NAMESPACE) return false;

    for (let node = document.firstChild; node; node = node.nextSibling) {
      if (node.nodeType !== 7) continue;
      // An XML declaration is the only processing instruction permitted.
      if (node.nodeName !== 'xml') return false;
      const encoding = /\bencoding\s*=\s*(['"])([^'"]+)\1/i.exec(node.nodeValue ?? '')?.[2];
      if (encoding && encoding.toLowerCase() !== 'utf-8') return false;
    }

    const elementsById = new Map<string, string>();
    const references: { id: string; property: string }[] = [];
    const pending = [{ element: root, depth: 1, insideClipPath: false }];
    let elements = 0;
    while (pending.length) {
      const item = pending.pop()!;
      const { element, depth } = item;
      if (
        ++elements > MAX_ELEMENTS ||
        depth > MAX_DEPTH ||
        element.namespaceURI !== SVG_NAMESPACE ||
        !STATIC_ELEMENTS.has(element.tagName)
      )
        return false;
      const insideClipPath = item.insideClipPath || element.tagName === 'clipPath';
      const id = element.getAttribute('id');
      if (id) {
        if (elementsById.has(id)) return false;
        elementsById.set(id, element.tagName);
      }
      if (!hasStaticAttributes(element, insideClipPath, references)) return false;
      for (let child = element.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 1)
          pending.push({ element: child as Element, depth: depth + 1, insideClipPath });
        else if (child.nodeType !== 3 && child.nodeType !== 4 && child.nodeType !== 8) return false;
      }
    }
    return references.every(({ id, property }) => {
      const target = elementsById.get(id);
      return property === 'clip-path'
        ? target === 'clipPath'
        : target === 'linearGradient' || target === 'radialGradient';
    });
  } catch {
    return false;
  }
}

function hasStaticAttributes(
  element: Element,
  insideClipPath: boolean,
  references: { id: string; property: string }[],
): boolean {
  const isStaticProperty = (property: string, value: string) => {
    if (!PRESENTATION_ATTRIBUTES.has(property)) return false;
    const reference = LOCAL_REFERENCE.exec(value)?.[1];
    if (!reference) return isStaticValue(value);
    if (property === 'clip-path' ? insideClipPath : property !== 'fill' && property !== 'stroke')
      return false;
    references.push({ id: reference, property });
    return true;
  };
  return Array.from(element.attributes).every((attribute) => {
    const { name, namespaceURI, value } = attribute;
    if (namespaceURI === XMLNS_NAMESPACE)
      return (
        (name === 'xmlns' && value === SVG_NAMESPACE) ||
        (name === 'xmlns:xlink' && value === 'http://www.w3.org/1999/xlink')
      );
    if (namespaceURI) return false;
    if (GEOMETRY_ATTRIBUTES.has(name)) return isStaticValue(value);
    if (name === 'style') {
      return value.split(';').every((declaration) => {
        if (!declaration.trim()) return true;
        const [property, ...values] = declaration.split(':');
        return values.length === 1 && isStaticProperty(property.trim(), values[0].trim());
      });
    }
    return isStaticProperty(name, value.trim());
  });
}

function isStaticValue(value: string): boolean {
  // The allowed syntax leaves no way to spell a URL, CSS escape or comment.
  return /^[\p{L}\p{N}_#.,+%\s-]*$/u.test(value.replace(NUMERIC_FUNCTION, ''));
}
