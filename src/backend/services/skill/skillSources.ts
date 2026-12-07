/**
 * Discovery sources. Each source resolves a candidate to an exact revision
 * and downloads its complete file set; nothing here validates, admits, or
 * installs. Candidates are opaque handles the module re-resolves on demand.
 */

import { createHttpClient, type HttpClient, isHttpError } from '@/backend/services/http';
import { SkillsError } from '@/shared/contracts/skills';
import type { Skill, SkillPackageIssue, SkillSource } from '@/shared/data/types/skill';
import { cherryinSkillLocator, parseCherryinSkillUrl } from '@/shared/utils/cherryinSkills';

import {
  parseSkillEntry,
  SKILL_FILE_MAX_BYTES,
  SKILL_PACKAGE_MAX_BYTES,
  SKILL_PACKAGE_MAX_FILES,
  type SkillPackageFiles,
} from './skillPackage';

export type SkillSourceCandidate = {
  candidateId: string;
  name: string;
  description: string;
  author: string | null;
  version: string | null;
  tags: string[];
  source: SkillSource;
  /** Already downloaded immutable bytes, retained only for the candidate's bounded lifetime. */
  acquisition?: SkillAcquisition;
  /** Lazy extractor over a retained archive buffer, so collection members inflate on demand. */
  acquire?: (signal?: AbortSignal) => Promise<SkillAcquisition>;
  /** Shared compressed archive backing `acquire`, deduplicated for candidate cache accounting. */
  retainedBuffer?: Uint8Array;
};

export type SkillAcquisition = {
  files: SkillPackageFiles;
  /** Expected package name from the source (the containing directory). */
  expectedName: string;
  /** Preflight validation issues detected from archive headers without inflating oversized files. */
  preflightIssues?: SkillPackageIssue[];
};

export interface SkillSourceAdapter {
  readonly registry: SkillSource['registry'];
  /** Re-resolves a locator to its current exact revision. */
  resolve(locator: string, signal?: AbortSignal): Promise<SkillSourceCandidate>;
  acquire(candidate: SkillSourceCandidate, signal?: AbortSignal): Promise<SkillAcquisition>;
}

/** Exact `SKILL.md` file URL on github.com; the containing directory is the Skill root. */
const GITHUB_SKILL_URL =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/blob\/([^/]+)\/((?:[^/]+\/)*)SKILL\.md$/;

export type GithubSkillLocation = { owner: string; repo: string; ref: string; directory: string };

export function parseGithubSkillUrl(url: string): GithubSkillLocation | null {
  const match = GITHUB_SKILL_URL.exec(url.trim());
  if (!match) return null;
  const directory = match[4]!.replace(/\/$/, '');
  if (directory.split('/').some((segment) => segment === '.' || segment === '..')) {
    return null;
  }
  try {
    return { owner: match[1]!, repo: match[2]!, ref: decodeURIComponent(match[3]!), directory };
  } catch {
    return null;
  }
}

export function githubSkillLocator(
  location: Pick<GithubSkillLocation, 'owner' | 'repo' | 'directory'>,
): string {
  return `github:${location.owner}/${location.repo}/${location.directory}`;
}

/** The origin identity an installed Skill was resolved from; equals its candidates' locator. */
export function installedSkillLocator(skill: Pick<Skill, 'sourceUrl'>): string | null {
  const cherryin = skill.sourceUrl ? parseCherryinSkillUrl(skill.sourceUrl) : null;
  if (cherryin?.entryPath) return cherryinSkillLocator(cherryin.id, cherryin.entryPath);
  const location = skill.sourceUrl ? parseGithubSkillUrl(skill.sourceUrl) : null;
  return location ? githubSkillLocator(location) : null;
}

function parseGithubLocator(locator: string): Omit<GithubSkillLocation, 'ref'> | null {
  const match = /^github:([^/]+)\/([^/]+)\/(.*)$/.exec(locator);
  return match ? { owner: match[1]!, repo: match[2]!, directory: match[3]! } : null;
}

type GithubTreeEntry = {
  path: string;
  type: 'blob' | 'tree' | 'commit';
  size?: number;
  mode?: string;
  sha: string;
};

export type GithubSkillSourceClients = {
  api: HttpClient;
  raw: HttpClient;
};

export function createGithubSkillClients(): GithubSkillSourceClients {
  return {
    api: createHttpClient({
      baseUrl: 'https://api.github.com',
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      timeoutMs: 15_000,
    }),
    raw: createHttpClient({ baseUrl: 'https://raw.githubusercontent.com', timeoutMs: 20_000 }),
  };
}

/**
 * Public GitHub repositories only. A mutable branch or tag is resolved to a
 * commit before anything is downloaded, so the accepted revision is exact and
 * the candidate handle carries it.
 */
export function createGithubSkillSource(clients: GithubSkillSourceClients): SkillSourceAdapter & {
  resolveUrl(url: string, signal?: AbortSignal): Promise<SkillSourceCandidate>;
  resolveRepository(
    owner: string,
    repo: string,
    options?: { ref?: string; directory?: string; name?: string },
    signal?: AbortSignal,
  ): Promise<SkillSourceCandidate[]>;
} {
  async function resolveLocation(
    location: GithubSkillLocation,
    signal?: AbortSignal,
  ): Promise<SkillSourceCandidate> {
    const sha = await resolveCommit(clients.api, location, signal);
    const entryPath = location.directory ? `${location.directory}/SKILL.md` : 'SKILL.md';
    const entry = parseSkillEntry(
      await downloadText(clients.raw, location, sha, entryPath, signal),
    );
    // Invalid frontmatter still lists the candidate; inspection reports the package issue.
    const frontmatter = entry && 'frontmatter' in entry ? entry.frontmatter : {};
    const name = typeof frontmatter.name === 'string' ? frontmatter.name.trim() : '';
    const description =
      typeof frontmatter.description === 'string' ? frontmatter.description.trim() : '';
    const directoryName = location.directory.split('/').pop()!;
    return {
      candidateId: `github:${location.owner}/${location.repo}/${sha}/${location.directory}`,
      name: name || directoryName,
      description: description || `Skill from ${location.owner}/${location.repo}`,
      author: location.owner,
      version: sha.slice(0, 12),
      tags: [],
      source: {
        registry: 'github',
        locator: githubSkillLocator(location),
        url: `https://github.com/${location.owner}/${location.repo}/blob/${encodeURIComponent(location.ref)}/${entryPath}`,
        revision: sha,
      },
    };
  }

  return {
    registry: 'github',
    async resolveRepository(owner, repo, options = {}, signal) {
      if (
        ![owner, repo].every(
          (part) => /^[A-Za-z0-9_.-]+$/.test(part) && part !== '.' && part !== '..',
        )
      )
        throw new SkillsError('source-invalid', 'Invalid GitHub repository.');
      const location = {
        owner,
        repo,
        ref: options.ref ?? 'HEAD',
        directory: options.directory ?? '',
      };
      const sha = await resolveCommit(clients.api, location, signal);
      const tree = await listTree(clients.api, location, sha, signal);
      const paths = tree
        .filter(
          (entry) =>
            entry.type === 'blob' &&
            (entry.path === 'SKILL.md' || entry.path.endsWith('/SKILL.md')),
        )
        .map((entry) => (entry.path === 'SKILL.md' ? '' : entry.path.slice(0, -9)))
        .filter((directory) => options.directory === undefined || directory === options.directory)
        .filter(
          (directory) => !options.name || directory.split('/').pop() === options.name || !directory,
        );
      if (paths.length > 20)
        throw new SkillsError(
          'source-invalid',
          'This repository has many Skills. Provide a specific Skill directory or page.',
        );
      const result: SkillSourceCandidate[] = [];
      for (const directory of paths) {
        const candidate = await resolveLocation({ ...location, directory, ref: sha }, signal);
        if (options.name && candidate.name !== options.name) continue;
        candidate.source.url = `https://github.com/${owner}/${repo}/blob/${encodeURIComponent(location.ref)}/${directory ? `${directory}/` : ''}SKILL.md`;
        result.push(candidate);
      }
      return result;
    },
    async resolveUrl(url, signal) {
      const location = parseGithubSkillUrl(url);
      if (!location) {
        throw new SkillsError('source-invalid', 'Enter the URL of a SKILL.md file on github.com.');
      }
      return resolveLocation(location, signal);
    },
    async resolve(locator, signal) {
      const location = parseGithubLocator(locator);
      if (!location) throw new SkillsError('source-invalid', `Invalid GitHub locator: ${locator}`);
      return resolveLocation({ ...location, ref: 'HEAD' }, signal);
    },
    async acquire(candidate, signal) {
      const location = parseGithubLocator(candidate.source.locator);
      if (!location)
        throw new SkillsError(
          'source-invalid',
          `Invalid GitHub locator: ${candidate.source.locator}`,
        );
      const sha = candidate.source.revision;
      const tree = await listTree(clients.api, location, sha, signal);
      const prefix = location.directory ? `${location.directory}/` : '';
      if (
        tree.some(
          (entry) =>
            entry.path.startsWith(prefix) && (entry.type === 'commit' || entry.mode === '120000'),
        )
      ) {
        throw new SkillsError(
          'package-invalid',
          'Skill packages cannot contain symlinks or submodules.',
        );
      }
      const blobs = tree.filter((entry) => entry.type === 'blob' && entry.path.startsWith(prefix));
      if (blobs.length === 0) {
        throw new SkillsError(
          'package-invalid',
          'The Skill directory has no files at this revision.',
        );
      }
      if (blobs.length > SKILL_PACKAGE_MAX_FILES) {
        throw new SkillsError('package-too-large', 'The Skill directory has too many files.', {
          details: { actual: blobs.length, limit: SKILL_PACKAGE_MAX_FILES, unit: 'files' },
        });
      }
      const declared = blobs.reduce((sum, entry) => sum + (entry.size ?? 0), 0);
      if (declared > SKILL_PACKAGE_MAX_BYTES) {
        throw new SkillsError('package-too-large', 'The Skill package exceeds the size limit.', {
          details: { actual: declared, limit: SKILL_PACKAGE_MAX_BYTES, unit: 'bytes' },
        });
      }
      const files = new Map<string, Uint8Array>();
      let total = 0;
      for (const entry of blobs) {
        const bytes = await downloadBytes(clients.raw, location, sha, entry.path, signal);
        total += bytes.byteLength;
        if (total > SKILL_PACKAGE_MAX_BYTES) {
          throw new SkillsError('package-too-large', 'The Skill package exceeds the size limit.', {
            details: { actual: total, limit: SKILL_PACKAGE_MAX_BYTES, unit: 'bytes' },
          });
        }
        files.set(entry.path.slice(prefix.length), bytes);
      }
      return { files, expectedName: location.directory.split('/').pop() || candidate.name };
    },
  };
}

async function resolveCommit(
  api: HttpClient,
  location: GithubSkillLocation,
  signal?: AbortSignal,
): Promise<string> {
  const response = await request<{ sha?: unknown }>(api, {
    method: 'GET',
    path: `/repos/${encodeURIComponent(location.owner)}/${encodeURIComponent(location.repo)}/commits/${encodeURIComponent(location.ref)}`,
    signal,
    maxResponseBytes: 256 * 1024,
  });
  const sha = response.sha;
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new SkillsError(
      'source-unreachable',
      'GitHub did not return a commit for this reference.',
    );
  }
  return sha;
}

async function listTree(
  api: HttpClient,
  location: Omit<GithubSkillLocation, 'ref'>,
  sha: string,
  signal?: AbortSignal,
): Promise<GithubTreeEntry[]> {
  const response = await request<{ tree?: unknown; truncated?: unknown }>(api, {
    method: 'GET',
    path: `/repos/${encodeURIComponent(location.owner)}/${encodeURIComponent(location.repo)}/git/trees/${sha}`,
    query: { recursive: '1' },
    signal,
    maxResponseBytes: 8 * 1024 * 1024,
  });
  if (!Array.isArray(response.tree)) {
    throw new SkillsError('source-unreachable', 'GitHub did not return the repository tree.');
  }
  const entries = response.tree as GithubTreeEntry[];
  if (response.truncated === true) {
    throw new SkillsError(
      'package-too-large',
      'The repository is too large to enumerate this Skill.',
    );
  }
  return entries;
}

async function downloadBytes(
  raw: HttpClient,
  location: Omit<GithubSkillLocation, 'ref'>,
  sha: string,
  path: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  try {
    const response = await request<ArrayBuffer>(raw, {
      method: 'GET',
      path: `/${encodeURIComponent(location.owner)}/${encodeURIComponent(location.repo)}/${sha}/${path.split('/').map(encodeURIComponent).join('/')}`,
      responseType: 'arraybuffer',
      signal,
      maxResponseBytes: SKILL_FILE_MAX_BYTES,
    });
    return new Uint8Array(response);
  } catch (error) {
    if (
      error instanceof SkillsError &&
      isHttpError(error.cause) &&
      error.cause.code === 'RESPONSE_TOO_LARGE'
    ) {
      throw new SkillsError('package-too-large', 'A Skill file exceeds the size limit.', {
        cause: error.cause,
        details: { limit: SKILL_FILE_MAX_BYTES, unit: 'bytes', subject: path },
      });
    }
    throw error;
  }
}

async function downloadText(
  raw: HttpClient,
  location: Omit<GithubSkillLocation, 'ref'>,
  sha: string,
  path: string,
  signal?: AbortSignal,
): Promise<string> {
  const bytes = await downloadBytes(raw, location, sha, path, signal);
  return new TextDecoder().decode(bytes);
}

async function request<T>(
  client: HttpClient,
  input: Parameters<HttpClient['request']>[0],
): Promise<T> {
  try {
    return (await client.request<T>(input)).data;
  } catch (error) {
    if (isHttpError(error)) {
      if (error.kind === 'cancelled') throw error;
      if (error.status === 404) {
        throw new SkillsError('not-found', 'The Skill was not found on GitHub.', { cause: error });
      }
      throw new SkillsError('source-unreachable', 'GitHub could not be reached.', { cause: error });
    }
    throw error;
  }
}
