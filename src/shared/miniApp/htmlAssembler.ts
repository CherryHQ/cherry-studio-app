import { sha256Hex } from '@/shared/utils/sha256';

import { normalizePackagePath } from './manifest';
import { buildMiniAppThemeCss } from './themeCss';
import { MINI_APP_LIMITS, type MiniAppManifest } from './types';

export const MINI_APP_CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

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

function readAttr(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return match ? (match[1] ?? match[2] ?? match[3] ?? null) : null;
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

  // Strip any untrusted CSP meta so the host CSP is authoritative.
  let html = entryHtml.replace(
    /<meta\b[^>]*http-equiv\s*=\s*(?:"Content-Security-Policy"|'Content-Security-Policy'|Content-Security-Policy)[^>]*>/gi,
    '',
  );

  // Replace stylesheet links: /__cherry/theme.css and package-relative CSS files.
  html = html.replace(/<link\b[^>]*>/gi, (tag) => {
    const rel = (readAttr(tag, 'rel') ?? '').toLowerCase();
    const href = readAttr(tag, 'href');
    if (!href) return tag;

    if (rel.split(/\s+/).includes('stylesheet')) {
      if (isThemeStylesheetHref(href)) {
        themeInjected = true;
        return `<style data-cherry-theme="1">${themeCss}</style>`;
      }
      const assetPath = resolveRelativePackagePath(entryPath, href);
      if (assetPath) {
        const bytes = readAsset(assetPath);
        if (bytes) {
          return `<style data-miniapp-src="${assetPath}">${escapeStyleClose(decoder.decode(bytes))}</style>`;
        }
      }
      return '';
    }

    if (rel.includes('icon')) {
      const assetPath = resolveRelativePackagePath(entryPath, href);
      if (assetPath) {
        const bytes = readAsset(assetPath);
        if (bytes && bytes.byteLength <= MINI_APP_LIMITS.maxInlineImageBytes) {
          const dataUrl = `data:${mediaTypeForMiniAppAsset(assetPath)};base64,${encodeBytesToBase64(bytes)}`;
          return tag.replace(href, dataUrl);
        }
      }
    }

    return tag;
  });

  // Inline local <script src="./..."></script> tags.
  html = html.replace(/<script\b([^>]*)>\s*<\/script>/gi, (full, attrs: string) => {
    const src = readAttr(`<script ${attrs}>`, 'src');
    if (!src) return full;
    const assetPath = resolveRelativePackagePath(entryPath, src);
    if (!assetPath) return '';
    const bytes = readAsset(assetPath);
    if (!bytes) return '';
    const scriptType = readAttr(`<script ${attrs}>`, 'type');
    const typeAttr = scriptType ? ` type="${scriptType}"` : '';
    return `<script${typeAttr} data-miniapp-src="${assetPath}">${escapeScriptClose(decoder.decode(bytes))}</script>`;
  });

  // Inline small local <img src="./..."> images as data URIs.
  html = html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = readAttr(tag, 'src');
    if (!src) return tag;
    const assetPath = resolveRelativePackagePath(entryPath, src);
    if (!assetPath) return tag;
    const bytes = readAsset(assetPath);
    if (!bytes || bytes.byteLength > MINI_APP_LIMITS.maxInlineImageBytes) return tag;
    const dataUrl = `data:${mediaTypeForMiniAppAsset(assetPath)};base64,${encodeBytesToBase64(bytes)}`;
    return tag.replace(src, dataUrl);
  });

  const headInjections = [
    `<meta http-equiv="Content-Security-Policy" content="${MINI_APP_CONTENT_SECURITY_POLICY}">`,
    ...(html.toLowerCase().includes('name="viewport"') ||
    html.toLowerCase().includes("name='viewport'")
      ? []
      : [
          '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
        ]),
    `<meta name="color-scheme" content="${colorScheme === 'dark' ? 'dark light' : 'light dark'}">`,
    ...(themeInjected ? [] : [`<style data-cherry-theme="1">${themeCss}</style>`]),
  ].join('\n');

  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<head\b[^>]*>/i, (open) => `${open}\n${headInjections}`);
  } else if (/<html\b[^>]*>/i.test(html)) {
    html = html.replace(/<html\b[^>]*>/i, (open) => `${open}\n<head>\n${headInjections}\n</head>`);
  } else {
    html = `<!doctype html>\n<html${colorScheme === 'dark' ? ' class="dark"' : ''}>\n<head>\n${headInjections}\n</head>\n<body>\n${html}\n</body>\n</html>`;
  }

  if (colorScheme === 'dark') {
    html = ensureDarkClassOnHtmlTag(html);
  }

  return html;
}

function ensureDarkClassOnHtmlTag(html: string): string {
  return html.replace(/<html\b([^>]*)>/i, (tag, attrs: string) => {
    const existingClass = readAttr(tag, 'class');
    if (existingClass !== null) {
      const classes = existingClass.split(/\s+/).filter(Boolean);
      if (classes.includes('dark')) return tag;
      return tag.replace(
        /\bclass\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i,
        `class="${[...classes, 'dark'].join(' ')}"`,
      );
    }
    return `<html class="dark"${attrs}>`;
  });
}

function slugifyMiniAppIdSegment(raw: string): string {
  const rawCleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const hasNonAscii = /[^\x00-\x7F]/.test(raw);
  if (hasNonAscii || !rawCleaned) {
    const hash = sha256Hex(new TextEncoder().encode(raw)).slice(0, 8);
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
