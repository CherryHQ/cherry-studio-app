/**
 * Pure package validation for `SKILL.md` packages.
 *
 * Input is the complete set of package files as bytes; output is either the
 * validated facts an installer commits or the validation issues a user sees.
 * Nothing here touches storage, the network, or the environment: package
 * validity is a property of the bytes alone, distinct from compatibility.
 */

import { isMap, parseDocument } from 'yaml';

import {
  SKILL_COMPATIBILITY_MAX_LENGTH,
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_ENTRY_FILENAME,
  SKILL_NAME_PATTERN,
  SKILL_NAME_MAX_LENGTH,
  SKILL_CONTENT_HASH_PREFIX,
  SKILL_INSTRUCTIONS_MAX_CHARACTERS,
  type SkillInvocation,
  type SkillManifestEntry,
  type SkillPackageIssue,
} from '@/shared/data/types/skill';
import { sha256HexChunks } from '@/shared/utils/sha256';

export const SKILL_PACKAGE_MAX_FILES = 200;
export const SKILL_PACKAGE_MAX_BYTES = 8 * 1024 * 1024;
export const SKILL_FILE_MAX_BYTES = 2 * 1024 * 1024;

/** Package-relative POSIX path to file bytes. */
export type SkillPackageFiles = ReadonlyMap<string, Uint8Array>;

export type SkillFrontmatter = {
  name?: unknown;
  description?: unknown;
  license?: unknown;
  compatibility?: unknown;
  metadata?: unknown;
  'allowed-tools'?: unknown;
  'disable-model-invocation'?: unknown;
  'user-invocable'?: unknown;
  [key: string]: unknown;
};

export type ValidatedSkillPackage = {
  name: string;
  description: string;
  author: string | null;
  version: string | null;
  license: string | null;
  compatibility: string | null;
  tags: string[];
  invocation: SkillInvocation;
  /** Markdown after the frontmatter block. */
  instructions: string;
  frontmatter: SkillFrontmatter;
  manifest: SkillManifestEntry[];
  contentHash: string;
};

export type SkillPackageValidation =
  | { ok: true; package: ValidatedSkillPackage }
  | { ok: false; issues: SkillPackageIssue[] };

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
/**
 * Claude Code runs `!`command`` spans before loading a Skill. Only a `!` right before a code span's
 * opening backtick on the same line is that syntax; a span that ends in `!` (`#DIV/0!`) is text.
 */
function hasShellInterpolation(body: string): boolean {
  return body.split('\n').some((line) => {
    let open = false;
    for (const match of line.matchAll(/`+/g)) {
      if (
        !open &&
        line[match.index - 1] === '!' &&
        line.includes(match[0], match.index + match[0].length)
      )
        return true;
      open = !open;
    }
    return false;
  });
}

export async function validateSkillPackage(
  files: SkillPackageFiles,
  options: { expectedName?: string } = {},
): Promise<SkillPackageValidation> {
  const issues: SkillPackageIssue[] = [];

  if (files.size > SKILL_PACKAGE_MAX_FILES) {
    issues.push({
      code: 'too-many-files',
      subject: String(files.size),
      actual: files.size,
      limit: SKILL_PACKAGE_MAX_FILES,
      unit: 'files',
    });
  }
  let totalBytes = 0;
  const normalizedPaths = new Set<string>();
  for (const [path, bytes] of files) {
    if (!isSafePackagePath(path)) {
      issues.push({ code: 'path-unsafe', subject: path });
      continue;
    }
    const folded = path.normalize('NFC').toLowerCase();
    if (normalizedPaths.has(folded)) {
      issues.push({ code: 'path-collision', subject: path });
    }
    normalizedPaths.add(folded);
    totalBytes += bytes.byteLength;
    if (bytes.byteLength > SKILL_FILE_MAX_BYTES) {
      issues.push({
        code: 'file-too-large',
        subject: path,
        actual: bytes.byteLength,
        limit: SKILL_FILE_MAX_BYTES,
        unit: 'bytes',
      });
    }
  }
  for (const path of normalizedPaths) {
    const segments = path.split('/');
    for (let length = 1; length < segments.length; length += 1) {
      if (normalizedPaths.has(segments.slice(0, length).join('/'))) {
        issues.push({ code: 'path-collision', subject: path });
        break;
      }
    }
  }
  if (totalBytes > SKILL_PACKAGE_MAX_BYTES) {
    issues.push({
      code: 'package-too-large',
      subject: String(totalBytes),
      actual: totalBytes,
      limit: SKILL_PACKAGE_MAX_BYTES,
      unit: 'bytes',
    });
  }

  const entryBytes = files.get(SKILL_ENTRY_FILENAME);
  if (!entryBytes) {
    issues.push({ code: 'entry-missing', subject: SKILL_ENTRY_FILENAME });
    return { ok: false, issues };
  }
  const entryText = decodeUtf8(entryBytes);
  if (entryText === null) {
    issues.push({ code: 'frontmatter-invalid', subject: 'encoding' });
    return { ok: false, issues };
  }
  const parsed = parseSkillEntry(entryText);
  if (!parsed) {
    issues.push({ code: 'frontmatter-missing', subject: null });
    return { ok: false, issues };
  }
  if ('error' in parsed) {
    issues.push({ code: 'frontmatter-invalid', subject: parsed.error });
    return { ok: false, issues };
  }
  const { frontmatter, body } = parsed;
  const instructionChars = [...body.trim()].length;
  if (instructionChars > SKILL_INSTRUCTIONS_MAX_CHARACTERS) {
    issues.push({
      code: 'file-too-large',
      subject: SKILL_ENTRY_FILENAME,
      actual: instructionChars,
      limit: SKILL_INSTRUCTIONS_MAX_CHARACTERS,
      unit: 'chars',
    });
  }
  for (const key of ['disable-model-invocation', 'user-invocable']) {
    if (frontmatter[key] !== undefined && typeof frontmatter[key] !== 'boolean') {
      issues.push({ code: 'frontmatter-invalid', subject: key });
    }
  }

  const name = typeof frontmatter.name === 'string' ? frontmatter.name.trim() : '';
  if (
    !name ||
    name.length > SKILL_NAME_MAX_LENGTH ||
    !SKILL_NAME_PATTERN.test(name) ||
    name !== name.normalize('NFC')
  ) {
    issues.push({ code: 'name-invalid', subject: name || null });
  } else if (options.expectedName !== undefined && options.expectedName !== name) {
    issues.push({ code: 'name-mismatch', subject: options.expectedName });
  }
  const description =
    typeof frontmatter.description === 'string' ? frontmatter.description.trim() : '';
  if (!description || description.length > SKILL_DESCRIPTION_MAX_LENGTH) {
    issues.push({ code: 'description-invalid', subject: null });
  }
  const compatibility = optionalString(frontmatter.compatibility);
  if (compatibility && compatibility.length > SKILL_COMPATIBILITY_MAX_LENGTH) {
    issues.push({ code: 'compatibility-too-long', subject: null });
  }
  for (const key of ['hooks', 'context', 'agent', 'model']) {
    if (frontmatter[key] !== undefined)
      issues.push({ code: 'unsupported-semantics', subject: key });
  }
  if (hasShellInterpolation(body)) {
    issues.push({ code: 'unsupported-semantics', subject: 'shell-interpolation' });
  }
  if (issues.length > 0) {
    return { ok: false, issues };
  }

  const metadata = readMetadata(frontmatter.metadata);
  const manifest: SkillManifestEntry[] = [];
  for (const [path, bytes] of files) {
    manifest.push({ path, size: bytes.byteLength, digest: await sha256HexChunks([bytes]) });
  }
  manifest.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    ok: true,
    package: {
      name,
      description,
      author: metadata.author,
      version: metadata.version,
      license: optionalString(frontmatter.license),
      compatibility,
      tags: metadata.tags,
      invocation: {
        modelInvocable: frontmatter['disable-model-invocation'] !== true,
        userInvocable: frontmatter['user-invocable'] !== false,
      },
      instructions: body.trim(),
      frontmatter,
      manifest,
      contentHash: await computeContentHash(files),
    },
  };
}

/**
 * Desktop's versioned full-directory hash (`SkillInstaller.computeContentHash`):
 * entries are visited depth-first in name order; a directory contributes
 * `D:<path bytes>:<path>`, a file `F:<path bytes>:<path>:<size>:<content>`.
 * The same package therefore has the same `content_hash` on both clients.
 */
export async function computeContentHash(files: SkillPackageFiles): Promise<string> {
  const encoder = new TextEncoder();
  const directories = new Set<string>();
  for (const path of files.keys()) {
    const parts = path.split('/');
    for (let index = 1; index < parts.length; index += 1)
      directories.add(parts.slice(0, index).join('/'));
  }
  const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0));
  const chunks: Uint8Array[] = [];
  const visit = (directory: string) => {
    const children = [...directories, ...files.keys()]
      .filter((path) => parentOf(path) === directory)
      .sort((a, b) => {
        const left = a.slice(a.lastIndexOf('/') + 1);
        const right = b.slice(b.lastIndexOf('/') + 1);
        return left < right ? -1 : left > right ? 1 : 0;
      });
    for (const path of children) {
      const pathBytes = encoder.encode(path);
      const content = files.get(path);
      if (!content) {
        chunks.push(encoder.encode(`D:${pathBytes.byteLength}:`), pathBytes);
        visit(path);
      } else {
        chunks.push(
          encoder.encode(`F:${pathBytes.byteLength}:`),
          pathBytes,
          encoder.encode(`:${content.byteLength}:`),
          content,
        );
      }
    }
  };
  visit('');
  return `${SKILL_CONTENT_HASH_PREFIX}${await sha256HexChunks(chunks)}`;
}

/**
 * Package-relative POSIX paths only: no absolute paths, drive letters, `.`
 * or `..` segments, backslashes, empty segments, or control characters.
 */
export function isSafePackagePath(path: string): boolean {
  if (!path || path.length > 512 || CONTROL_CHARACTERS.test(path)) return false;
  if (path.startsWith('/') || path.includes('\\') || /^[a-zA-Z]:/.test(path)) return false;
  const segments = path.split('/');
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

export function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

type ParsedEntry = { frontmatter: SkillFrontmatter; body: string } | { error: string } | null;

/** Splits the leading `---` block from the body; returns null without a block. */
export function parseSkillEntry(text: string): ParsedEntry {
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const lines = source.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return null;
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end === -1) return { error: 'unterminated' };
  try {
    const document = parseDocument(lines.slice(1, end).join('\n'), { stringKeys: true });
    const issue = document.errors[0] ?? document.warnings[0];
    if (issue) return { error: issue.message };
    if (!isMap(document.contents)) return { error: 'frontmatter must be a mapping' };
    const frontmatter: SkillFrontmatter = document.toJS({ maxAliasCount: 100 });
    return { frontmatter, body: lines.slice(end + 1).join('\n') };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'invalid YAML' };
  }
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readMetadata(value: unknown): {
  author: string | null;
  version: string | null;
  tags: string[];
} {
  if (!value || typeof value !== 'object') return { author: null, version: null, tags: [] };
  const record = value as Record<string, unknown>;
  const rawTags = record.tags;
  const tags =
    typeof rawTags === 'string'
      ? rawTags
          .split(/[,\s]+/)
          .map((tag) => tag.trim())
          .filter(Boolean)
      : Array.isArray(rawTags)
        ? rawTags
            .filter((tag): tag is string => typeof tag === 'string' && Boolean(tag.trim()))
            .map((tag) => tag.trim())
        : [];
  const version = record.version;
  return {
    author: optionalString(record.author),
    version: typeof version === 'number' ? String(version) : optionalString(version),
    tags: [...new Set(tags)].slice(0, 16),
  };
}
