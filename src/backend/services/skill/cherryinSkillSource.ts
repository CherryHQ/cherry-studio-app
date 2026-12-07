import { isHttpError } from '@/backend/services/http';
import { SkillsError } from '@/shared/contracts/skills';
import { SkillNameSchema, type SkillPackageIssue } from '@/shared/data/types/skill';
import {
  cherryinSkillLocator,
  cherryinSkillUrl,
  parseCherryinSkillUrl,
} from '@/shared/utils/cherryinSkills';
import { sha256Hex } from '@/shared/utils/sha256';

import type { CherryinSkillClient } from './cherryinSkillClient';
import {
  openSkillCollectionArchive,
  SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES,
} from './skillArchive';
import {
  decodeUtf8,
  parseSkillEntry,
  SKILL_FILE_MAX_BYTES,
  SKILL_PACKAGE_MAX_BYTES,
  SKILL_PACKAGE_MAX_FILES,
} from './skillPackage';
import type { SkillAcquisition, SkillSourceAdapter, SkillSourceCandidate } from './skillSources';

const MAX_COLLECTION_SKILLS = 256;

export function createCherryinSkillSource(marketplace: CherryinSkillClient): SkillSourceAdapter & {
  resolveUrl(url: string, signal?: AbortSignal): Promise<SkillSourceCandidate[]>;
} {
  async function resolveUrl(raw: string, signal?: AbortSignal): Promise<SkillSourceCandidate[]> {
    const location = parseCherryinSkillUrl(raw);
    if (!location) throw new SkillsError('source-invalid', 'Provide a CherryIN Skill URL.');
    const detail = await marketplace.detail(location.id, signal);
    if (!detail.hasPackage) throw new SkillsError('not-found', 'This Skill has no package.');
    if ((detail.packageSize ?? 0) > SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES)
      throw new SkillsError(
        'package-too-large',
        `The Skill archive exceeds ${SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES} bytes.`,
        {
          details: {
            actual: detail.packageSize!,
            limit: SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES,
            unit: 'bytes',
          },
        },
      );
    let archive: Uint8Array;
    try {
      const response = await marketplace.client.request<ArrayBuffer>({
        method: 'GET',
        path: `/api/skills/${encodeURIComponent(location.id)}/download`,
        credentials: 'omit',
        responseType: 'arraybuffer',
        signal,
        timeoutMs: 60_000,
        maxResponseBytes: SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES,
      });
      archive = new Uint8Array(response.data);
    } catch (error) {
      signal?.throwIfAborted();
      if (isHttpError(error) && error.code === 'RESPONSE_TOO_LARGE') {
        throw new SkillsError(
          'package-too-large',
          `The Skill archive exceeds ${SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES} bytes.`,
          {
            cause: error,
            details: {
              limit: SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES,
              unit: 'bytes',
            },
          },
        );
      }
      throw new SkillsError('source-unreachable', 'The CherryIN package could not be downloaded.', {
        cause: error,
      });
    }
    // Preflight the archive directory without inflating the whole collection at once.
    const opened = openSkillCollectionArchive(archive);
    const skillEntries = opened.entries
      .filter((entry) => entry.name.split('/').pop() === 'SKILL.md')
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    if (!skillEntries.length)
      throw new SkillsError('package-invalid', 'The package has no SKILL.md.');
    if (skillEntries.length > MAX_COLLECTION_SKILLS)
      throw new SkillsError(
        'package-too-large',
        'Choose a smaller collection or a specific GitHub Skill directory.',
        {
          details: {
            actual: skillEntries.length,
            limit: MAX_COLLECTION_SKILLS,
            unit: 'files',
          },
        },
      );
    const paths = skillEntries.map((entry) => entry.name);
    const common = paths[0]!.split('/').slice(0, -1);
    while (common.length && !paths.every((path) => path.startsWith(`${common.join('/')}/`)))
      common.pop();
    const wrapper = common.length ? `${common.join('/')}/` : '';
    const revision = sha256Hex(archive);

    // Inflate only SKILL.md entries within the per-file ceiling to read candidate metadata.
    const readableEntries = skillEntries.filter((entry) => entry.size <= SKILL_FILE_MAX_BYTES);
    const entryFiles = await opened.extract(readableEntries, { signal });

    const candidates = skillEntries.map((skillEntry): SkillSourceCandidate => {
      const path = skillEntry.name;
      const root = path.slice(0, -'SKILL.md'.length);
      const entryPath = path.slice(wrapper.length);
      const bytes = entryFiles.get(path);
      const text = bytes ? decodeUtf8(bytes) : null;
      const parsed = text === null ? null : parseSkillEntry(text);
      const metadata = parsed && 'frontmatter' in parsed ? parsed.frontmatter : {};
      const declaredName = SkillNameSchema.safeParse(metadata.name);
      const fallback = root
        .slice(0, -1)
        .split('/')
        .pop()
        ?.toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 64)
        .replace(/-$/, '');
      const name = declaredName.success ? declaredName.data : fallback || 'invalid-skill';
      const memberEntries = opened.entries.filter((entry) => entry.name.startsWith(root));
      return {
        candidateId: `cherryin:${encodeURIComponent(location.id)}:${revision}:${entryPath}`,
        name,
        description:
          (typeof metadata.description === 'string' ? metadata.description.trim() : '') ||
          detail.description.en ||
          name,
        author: detail.author,
        version: detail.version,
        tags: detail.tags,
        source: {
          registry: 'cherryin',
          locator: cherryinSkillLocator(location.id, entryPath),
          url: cherryinSkillUrl(location.id, entryPath),
          revision,
        },
        retainedBuffer: archive,
        acquire: async (acquireSignal): Promise<SkillAcquisition> => {
          acquireSignal?.throwIfAborted();
          const preflightIssues: SkillPackageIssue[] = [];
          if (memberEntries.length > SKILL_PACKAGE_MAX_FILES) {
            preflightIssues.push({
              code: 'too-many-files',
              subject: String(memberEntries.length),
              actual: memberEntries.length,
              limit: SKILL_PACKAGE_MAX_FILES,
              unit: 'files',
            });
          }
          let totalBytes = 0;
          for (const entry of memberEntries) {
            totalBytes += entry.size;
            if (entry.size > SKILL_FILE_MAX_BYTES) {
              preflightIssues.push({
                code: 'file-too-large',
                subject: entry.name.slice(root.length),
                actual: entry.size,
                limit: SKILL_FILE_MAX_BYTES,
                unit: 'bytes',
              });
            }
          }
          if (totalBytes > SKILL_PACKAGE_MAX_BYTES) {
            preflightIssues.push({
              code: 'package-too-large',
              subject: String(totalBytes),
              actual: totalBytes,
              limit: SKILL_PACKAGE_MAX_BYTES,
              unit: 'bytes',
            });
          }
          if (preflightIssues.length > 0) {
            return { expectedName: name, files: new Map(), preflightIssues };
          }
          const extracted = await opened.extract(memberEntries, {
            maxExpandedBytes: SKILL_PACKAGE_MAX_BYTES,
            signal: acquireSignal,
          });
          return {
            expectedName: name,
            files: new Map(
              [...extracted].map(([entryName, entryBytes]) => [
                entryName.slice(root.length),
                entryBytes,
              ]),
            ),
          };
        },
      };
    });
    const selected = location.entryPath
      ? candidates.filter(
          (candidate) =>
            parseCherryinSkillUrl(candidate.source.url!)?.entryPath === location.entryPath,
        )
      : candidates;
    if (!selected.length)
      throw new SkillsError('not-found', 'This collection member no longer exists.');
    return selected;
  }

  return {
    registry: 'cherryin',
    resolveUrl,
    async resolve(locator, signal) {
      const match = /^cherryin:([^/]+)\/(.+)$/.exec(locator);
      if (!match) throw new SkillsError('source-invalid', 'Invalid CherryIN locator.');
      return (
        await resolveUrl(cherryinSkillUrl(decodeURIComponent(match[1]!), match[2]!), signal)
      )[0]!;
    },
    async acquire(candidate, signal) {
      signal?.throwIfAborted();
      if (candidate.acquire) return candidate.acquire(signal);
      if (!candidate.acquisition)
        throw new SkillsError('candidate-expired', 'Resolve the CherryIN package again.');
      return candidate.acquisition;
    },
  };
}
