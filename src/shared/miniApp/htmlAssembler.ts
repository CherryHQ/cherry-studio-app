import { profileScopedName } from '@/shared/data/activeProfile';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { normalizePackagePath } from './manifest';
import { buildMiniAppThemeCss } from './themeCss';
import { MINI_APP_LIMITS, type MiniAppManifest } from './types';

export const MINI_APP_CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

export function getMiniAppBaseUrl(runtimeKey: string): string {
  // Give each installation its own registrable domain, including for Domain cookies.
  const id = sha256HexOfText(profileScopedName(runtimeKey)).slice(0, 24);
  return `https://cherry-miniapp-${id}.invalid/`;
}

export function isMiniAppOrigin(url: string, appBaseUrl: string): boolean {
  try {
    const target = new URL(url);
    return target.protocol === 'https:' && target.origin === new URL(appBaseUrl).origin;
  } catch {
    return false;
  }
}

export function isAllowedMiniAppNavigation(url: string, appBaseUrl: string): boolean {
  return url === 'about:blank' || isMiniAppOrigin(url, appBaseUrl);
}

const MEDIA_TYPES_BY_EXT: Readonly<Record<string, string>> = {
  css: 'text/css',
  gif: 'image/gif',
  htm: 'text/html',
  html: 'text/html',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  js: 'application/javascript',
  json: 'application/json',
  mjs: 'application/javascript',
  png: 'image/png',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  webp: 'image/webp',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

export function mediaTypeForMiniAppAsset(path: string): string {
  const dot = path.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  const ext = path.slice(dot + 1).toLowerCase();
  return MEDIA_TYPES_BY_EXT[ext] ?? 'application/octet-stream';
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const triple = (a << 16) | (b << 8) | c;
    output += alphabet[(triple >> 18) & 63];
    output += alphabet[(triple >> 12) & 63];
    output += i + 1 < bytes.length ? alphabet[(triple >> 6) & 63] : '=';
    output += i + 2 < bytes.length ? alphabet[triple & 63] : '=';
  }
  return output;
}

export function decodeBase64ToBytes(base64: string): Uint8Array | null {
  const cleaned = base64.replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array(0);
  if (cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) return null;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((cleaned.length / 4) * 3 - padding);
  let outIndex = 0;
  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = alphabet.indexOf(cleaned[i]!);
    const c1 = alphabet.indexOf(cleaned[i + 1]!);
    const c2 = cleaned[i + 2] === '=' ? 0 : alphabet.indexOf(cleaned[i + 2]!);
    const c3 = cleaned[i + 3] === '=' ? 0 : alphabet.indexOf(cleaned[i + 3]!);
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return null;
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out[outIndex++] = (triple >> 16) & 255;
    if (outIndex < out.length) out[outIndex++] = (triple >> 8) & 255;
    if (outIndex < out.length) out[outIndex++] = triple & 255;
  }
  return out;
}

export function resolveRelativePackagePath(entryPath: string, href: string): string | null {
  const trimmed = href.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('//') ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
  ) {
    return null;
  }
  const withoutQuery = trimmed.split(/[?#]/)[0] ?? '';
  if (!withoutQuery) return null;
  if (withoutQuery.startsWith('/')) {
    return normalizePackagePath(withoutQuery.slice(1));
  }
  const baseDir = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/')) : '';
  const combined = baseDir ? `${baseDir}/${withoutQuery}` : withoutQuery;
  const parts = combined.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (resolved.length === 0) return null;
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return normalizePackagePath(resolved.join('/'));
}

function escapeStyleClose(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

function escapeScriptClose(js: string): string {
  return js.replace(/<\/script/gi, '<\\/script');
}

function isThemeStylesheetHref(href: string): boolean {
  const clean = href.trim().split(/[?#]/)[0];
  return (
    clean === '/__cherry/theme.css' ||
    clean === '__cherry/theme.css' ||
    clean === './__cherry/theme.css'
  );
}

type HtmlAttribute = { value: string; start: number; end: number };

const RAW_TEXT_TAGS = new Set([
  'script',
  'style',
  'title',
  'textarea',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'noscript',
]);

// Read an entire tag before looking for more markup. Attribute offsets are relative to the tag.
function readTag(html: string, start: number, cursor: number) {
  const attrs = new Map<string, HtmlAttribute>();
  const name = /[^\t\n\f\r />][^\t\n\f\r />=]*/y;
  const space = /[\t\n\f\r ]/;
  while (cursor < html.length) {
    if (html[cursor] === '>') return { attrs, end: cursor + 1 };
    if (space.test(html[cursor]!) || html[cursor] === '/') {
      cursor++;
      continue;
    }
    const attrStart = cursor;
    name.lastIndex = cursor;
    const key = name.exec(html)![0].toLowerCase();
    cursor = name.lastIndex;
    let end = cursor;
    let value = '';
    while (cursor < html.length && space.test(html[cursor]!)) cursor++;
    if (html[cursor] === '=') {
      cursor++;
      while (cursor < html.length && space.test(html[cursor]!)) cursor++;
      const quote = html[cursor];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, cursor + 1);
        if (close < 0) return null;
        value = html.slice(cursor + 1, close);
        cursor = close + 1;
      } else {
        const valueStart = cursor;
        while (cursor < html.length && !space.test(html[cursor]!) && html[cursor] !== '>') cursor++;
        value = html.slice(valueStart, cursor);
      }
      end = cursor;
    }
    if (!attrs.has(key)) attrs.set(key, { value, start: attrStart - start, end: end - start });
  }
  return null;
}

function rawTextEnd(html: string, name: string, start: number): number {
  // In double-escaped script data the first </script> only ends the inner escape.
  const token =
    name === 'script'
      ? /<!--|-->|<\/?script(?=[\t\n\f\r />])/gi
      : new RegExp('</' + name + '(?=[\\t\\n\\f\\r />])', 'gi');
  token.lastIndex = start;
  let state: 'data' | 'escaped' | 'double-escaped' = 'data';
  let match;
  while ((match = token.exec(html))) {
    if (match[0] === '<!--') {
      if (state === 'data') state = 'escaped';
      token.lastIndex -= 2; // The two dashes can also begin -->.
    } else if (match[0] === '-->') {
      state = 'data';
    } else if (match[0].startsWith('</')) {
      if (state !== 'double-escaped') {
        return readTag(html, match.index, token.lastIndex)?.end ?? html.length;
      }
      state = 'escaped';
    } else if (state === 'escaped') {
      state = 'double-escaped';
    }
  }
  return html.length;
}

function* scanStartTags(html: string) {
  const markup = /<!--|<[!?]|<\/?([a-z][^\t\n\f\r />]*)|<\//gi;
  const commentEnd = /--!?>/g;
  let lastIndex = 0;
  let sawContentBeforeHead = false;
  let match;
  while ((match = markup.exec(html))) {
    if (!sawContentBeforeHead && /[^\t\n\f\r ]/.test(html.slice(lastIndex, match.index))) {
      sawContentBeforeHead = true;
    }
    const name = match[1]?.toLowerCase();
    if (!name) {
      if (
        match[0] === '<!--' &&
        !html.startsWith('>', markup.lastIndex) &&
        !html.startsWith('->', markup.lastIndex)
      ) {
        commentEnd.lastIndex = markup.lastIndex;
        if (!commentEnd.exec(html)) return;
        markup.lastIndex = commentEnd.lastIndex;
      } else {
        const end = html.indexOf('>', markup.lastIndex);
        if (end < 0) return;
        markup.lastIndex = end + 1;
      }
      lastIndex = markup.lastIndex;
      continue;
    }
    const start = match.index;
    const tag = readTag(html, start, markup.lastIndex);
    if (!tag) return;
    markup.lastIndex = tag.end;
    if (match[0].startsWith('</')) {
      sawContentBeforeHead = true;
      lastIndex = markup.lastIndex;
      continue;
    }
    if (name === 'plaintext') return;
    if (RAW_TEXT_TAGS.has(name)) markup.lastIndex = rawTextEnd(html, name, tag.end);
    const beforeContent = !sawContentBeforeHead;
    if (name !== 'html' && name !== 'head') sawContentBeforeHead = true;
    lastIndex = markup.lastIndex;
    if (!/^(?:html|head|meta|script|link|img)$/.test(name)) continue;
    yield { name, start, end: markup.lastIndex, attrs: tag.attrs, beforeContent };
  }
}

function quotedAttribute(value: string): string {
  return '"' + value.replace(/"/g, '&quot;') + '"';
}

function metaToken(attr: HtmlAttribute | undefined): string | undefined {
  return attr?.value
    .replace(/&#(?:x([a-f\d]+)|(\d+));?/gi, (raw, hex: string, decimal: string) => {
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
      return code < 128 ? String.fromCharCode(code) : raw;
    })
    .trim()
    .toLowerCase();
}

function replaceAttribute(tag: string, attr: HtmlAttribute, name: string, value: string): string {
  return tag.slice(0, attr.start) + name + '=' + quotedAttribute(value) + tag.slice(attr.end);
}

function ensureDarkClassOnHtmlTag(tag: string, attr: HtmlAttribute | undefined): string {
  if (!attr) return tag.slice(0, 5) + ' class="dark"' + tag.slice(5);
  const classes = attr.value.split(/\s+/).filter(Boolean);
  if (classes.includes('dark')) return tag;
  return replaceAttribute(tag, attr, 'class', [...classes, 'dark'].join(' '));
}

export type AssembleMiniAppHtmlInput = {
  entryPath: string;
  entryHtml: string;
  colorScheme: 'light' | 'dark';
  readAsset: (packagePath: string) => Uint8Array | null;
};

/**
 * Assembles a multi-file `.miniapp` entry HTML into a self-contained sandboxed document:
 * replaces `/__cherry/theme.css`, inlines local `./` stylesheets, scripts, and small images,
 * and injects strict CSP + mobile viewport metadata. Relative `fetch('./...')` calls are
 * fulfilled at runtime through the `window.cherry` host bridge.
 */
export function assembleMiniAppHtml({
  entryPath,
  entryHtml,
  colorScheme,
  readAsset,
}: AssembleMiniAppHtmlInput): string {
  const decoder = new TextDecoder();
  const themeCss = escapeStyleClose(buildMiniAppThemeCss(colorScheme));
  let themeInjected = false;
  let hasViewport = false;
  const parts: string[] = [];
  let htmlIndex: number | undefined;
  let headIndex: number | undefined;
  let cursor = 0;

  for (const { name, start, end, attrs, beforeContent } of scanStartTags(entryHtml)) {
    parts.push(entryHtml.slice(cursor, start));
    cursor = end;
    let tag = entryHtml.slice(start, end);

    if (name === 'html' && htmlIndex === undefined && headIndex === undefined && beforeContent) {
      if (colorScheme === 'dark') tag = ensureDarkClassOnHtmlTag(tag, attrs.get('class'));
      htmlIndex = parts.length;
    } else if (name === 'head' && headIndex === undefined && beforeContent) {
      headIndex = parts.length;
    } else if (name === 'meta') {
      if (metaToken(attrs.get('http-equiv')) === 'content-security-policy') continue;
      if (metaToken(attrs.get('name')) === 'viewport') hasViewport = true;
    } else if (name === 'script' && attrs.has('src')) {
      const path = resolveRelativePackagePath(entryPath, attrs.get('src')!.value);
      if (!path) continue;
      const bytes = readAsset(path);
      if (!bytes) continue;
      const type = attrs.get('type')?.value;
      const typeAttr = type === undefined ? '' : ` type=${quotedAttribute(type)}`;
      const js = escapeScriptClose(decoder.decode(bytes));
      tag = `<script${typeAttr} data-miniapp-src=${quotedAttribute(path)}>${js}</script>`;
    } else if (name === 'link' || name === 'img') {
      const attrName = name === 'img' ? 'src' : 'href';
      const attr = attrs.get(attrName);
      const rel = attrs.get('rel')?.value.toLowerCase() ?? '';
      if (name === 'link' && attr?.value && rel.split(/\s+/).includes('stylesheet')) {
        if (isThemeStylesheetHref(attr.value)) {
          themeInjected = true;
          tag = `<style data-cherry-theme="1">${themeCss}</style>`;
        } else {
          const path = resolveRelativePackagePath(entryPath, attr.value);
          if (!path) continue;
          const bytes = readAsset(path);
          if (!bytes) continue;
          const css = escapeStyleClose(decoder.decode(bytes));
          tag = `<style data-miniapp-src=${quotedAttribute(path)}>${css}</style>`;
        }
      } else if (attr?.value && (name === 'img' || rel.includes('icon'))) {
        const path = resolveRelativePackagePath(entryPath, attr.value);
        const bytes = path && readAsset(path);
        if (path && bytes && bytes.byteLength <= MINI_APP_LIMITS.maxInlineImageBytes) {
          const dataUrl = `data:${mediaTypeForMiniAppAsset(path)};base64,${encodeBytesToBase64(bytes)}`;
          tag = replaceAttribute(tag, attr, attrName, dataUrl);
        }
      }
    }
    parts.push(tag);
  }
  parts.push(entryHtml.slice(cursor));

  const headInjections = [
    `<meta http-equiv="Content-Security-Policy" content="${MINI_APP_CONTENT_SECURITY_POLICY}">`,
    ...(hasViewport
      ? []
      : [
          '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
        ]),
    `<meta name="color-scheme" content="${colorScheme === 'dark' ? 'dark light' : 'light dark'}">`,
    ...(themeInjected ? [] : [`<style data-cherry-theme="1">${themeCss}</style>`]),
  ].join('\n');

  if (headIndex !== undefined) {
    parts[headIndex] += `\n${headInjections}`;
  } else if (htmlIndex !== undefined) {
    parts[htmlIndex] += `\n<head>\n${headInjections}\n</head>`;
  } else {
    const root = colorScheme === 'dark' ? '<html class="dark">' : '<html>';
    return `<!doctype html>\n${root}\n<head>\n${headInjections}\n</head>\n<body>\n${parts.join('')}\n</body>\n</html>`;
  }
  return parts.join('');
}

function slugifyMiniAppIdSegment(raw: string): string {
  const rawCleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const hasNonAscii = /[^\x00-\x7F]/.test(raw);
  if (hasNonAscii || !rawCleaned) {
    const hash = sha256HexOfText(raw).slice(0, 8);
    return rawCleaned ? `${rawCleaned.slice(0, 23)}-${hash}` : `app-${hash}`;
  }
  return rawCleaned;
}

export function extractHtmlTitle(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = match?.[1]?.replace(/\s+/g, ' ').trim();
  return title ? title.slice(0, MINI_APP_LIMITS.maxNameLength) : null;
}

/**
 * Wraps a standalone HTML snippet into a standard Desktop-compatible `.miniapp` manifest + entry.
 */
export function wrapSingleHtmlAsMiniApp(input: {
  html: string;
  title?: string;
  description?: string;
  id?: string;
}): { manifest: MiniAppManifest; files: Map<string, Uint8Array> } {
  const resolvedTitle =
    input.title?.trim().slice(0, MINI_APP_LIMITS.maxNameLength) ||
    extractHtmlTitle(input.html) ||
    'MiniApp';
  const slug = slugifyMiniAppIdSegment(resolvedTitle);
  const id = input.id?.trim() || `local.cherry.${slug}`;
  const description =
    input.description?.trim().slice(0, MINI_APP_LIMITS.maxDescriptionLength) ||
    `${resolvedTitle} saved from Cherry Mobile.`;

  const manifest: MiniAppManifest = {
    id,
    name: resolvedTitle,
    description,
    version: '1.0.0',
    entry: 'index.html',
    permissions: ['storage.*'],
    optionalPermissions: ['ai.chat', 'clipboard.write', 'notification.show'],
  };

  const encoder = new TextEncoder();
  const files = new Map<string, Uint8Array>([
    ['manifest.json', encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`)],
    ['index.html', encoder.encode(input.html)],
  ]);

  return { manifest, files };
}
