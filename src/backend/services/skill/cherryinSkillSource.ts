import { isHttpError } from '@/backend/services/http';
import { isSkillsError, SkillsError } from '@/shared/contracts/skills';
import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  SkillNameSchema,
  type SkillPackageIssue,
} from '@/shared/data/types/skill';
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
  skillArchiveTooLarge,
} from './skillArchive';
import {
  decodeUtf8,
  parseSkillEntry,
  type SkillFrontmatter,
  SKILL_FILE_MAX_BYTES,
  SKILL_PACKAGE_MAX_BYTES,
  SKILL_PACKAGE_MAX_FILES,
} from './skillPackage';
import type { SkillSourceAdapter, SkillSourceCandidate } from './skillSources';

const MAX_COLLECTION_SKILLS = 256;

export function createCherryinSkillSource(marketplace: CherryinSkillClient): SkillSourceAdapter & {
  resolveUrl(url: string, signal?: AbortSignal): Promise<SkillSourceCandidate[]>;
} {
  async function resolveUrl(raw: string, signal?: AbortSignal): Promise<SkillSourceCandidate[]> {
    const location = parseCherryinSkillUrl(raw);
    if (!location) throw new SkillsError('source-invalid', 'Provide a CherryIN Skill URL.');
    const detail = await marketplace.detail(location.id, signal);
    if (!detail.hasPackage) throw new SkillsError('not-found', 'This Skill has no package.');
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
        throw skillArchiveTooLarge(SKILL_COLLECTION_ARCHIVE_MAX_COMPRESSED_BYTES, undefined, error);
      }
      throw new SkillsError('source-unreachable', 'The CherryIN package could not be downloaded.', {
        cause: error,
      });
    }
    const opened = openSkillCollectionArchive(archive);
    const skillEntries = opened.entries.filter(
      (entry) => entry.name.split('/').pop() === 'SKILL.md',
    );
    if (!skillEntries.length)
      throw new SkillsError('package-invalid', 'The package has no SKILL.md.');
    if (!location.entryPath && skillEntries.length > MAX_COLLECTION_SKILLS)
      throw new SkillsError('package-too-large', 'The collection has too many SKILL.md files.', {
        details: { actual: skillEntries.length, limit: MAX_COLLECTION_SKILLS, unit: 'files' },
      });
    const paths = skillEntries.map((entry) => entry.name);
    const common = paths[0]!.split('/').slice(0, -1);
    while (common.length && !paths.every((path) => path.startsWith(`${common.join('/')}/`)))
      common.pop();
    const wrapper = common.length ? `${common.join('/')}/` : '';
    const revision = sha256Hex(archive);

    const key = `cherryin:${encodeURIComponent(location.id)}:${revision}`;
    const candidates: SkillSourceCandidate[] = [];
    for (const entry of skillEntries) {
      const path = entry.name;
      const root = path.slice(0, -'SKILL.md'.length);
      const entryPath = path.slice(wrapper.length);
      if (location.entryPath && entryPath !== location.entryPath) continue;
      signal?.throwIfAborted();
      let metadata: SkillFrontmatter = {};
      if (entry.size <= SKILL_FILE_MAX_BYTES) {
        try {
          const bytes = (await opened.extract([entry], signal)).get(path)!;
          const text = decodeUtf8(bytes);
          const parsed = text === null ? null : parseSkillEntry(text);
          if (parsed && 'frontmatter' in parsed) metadata = parsed.frontmatter;
        } catch (error) {
          if (!isSkillsError(error) || error.code !== 'package-invalid') throw error;
          // Keep the member visible. Acquisition reports its invalid package.
        }
      }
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
      candidates.push({
        candidateId: `${key}:${entryPath}`,
        name,
        description:
          (typeof metadata.description === 'string'
            ? metadata.description.trim().slice(0, SKILL_DESCRIPTION_MAX_LENGTH)
            : '') ||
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
        archiveMember: { key, archive: opened, entryName: path },
      });
    }
    if (!candidates.length)
      throw new SkillsError('not-found', 'This collection member no longer exists.');
    return candidates.sort((a, b) =>
      a.candidateId < b.candidateId ? -1 : a.candidateId > b.candidateId ? 1 : 0,
    );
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
      const member = candidate.archiveMember;
      if (!member)
        throw new SkillsError('candidate-expired', 'Resolve the CherryIN package again.');
      const root = member.entryName.slice(0, -'SKILL.md'.length);
      const entries = member.archive.entries.filter((entry) => entry.name.startsWith(root));
      const issues: SkillPackageIssue[] = [];
      if (entries.length > SKILL_PACKAGE_MAX_FILES) {
        issues.push({
          code: 'too-many-files',
          subject: null,
          size: { actual: entries.length, limit: SKILL_PACKAGE_MAX_FILES, unit: 'files' },
        });
      }
      let totalBytes = 0;
      for (const entry of entries) {
        totalBytes += entry.size;
        if (entry.size > SKILL_FILE_MAX_BYTES) {
          issues.push({
            code: 'file-too-large',
            subject: entry.name.slice(root.length),
            size: { actual: entry.size, limit: SKILL_FILE_MAX_BYTES, unit: 'bytes' },
          });
        }
      }
      if (totalBytes > SKILL_PACKAGE_MAX_BYTES) {
        issues.push({
          code: 'package-too-large',
          subject: null,
          size: { actual: totalBytes, limit: SKILL_PACKAGE_MAX_BYTES, unit: 'bytes' },
        });
      }
      if (issues.length) return { ok: false, issues };
      try {
        const files = await member.archive.extract(entries, signal, root);
        return { ok: true, files, expectedName: candidate.name };
      } catch (error) {
        if (!isSkillsError(error) || error.code !== 'package-invalid') throw error;
        return { ok: false, issues: [{ code: 'package-invalid', subject: null }] };
      }
    },
  };
}
