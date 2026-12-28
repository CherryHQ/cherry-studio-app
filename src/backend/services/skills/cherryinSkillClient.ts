import * as z from 'zod';

import { createHttpClient } from '@/backend/services/http';
import type {
  CherryinSkill,
  CherryinSkillDetail,
  CherryinSkillQuery,
} from '@/shared/contracts/skillMarketplace';
import { SkillsError } from '@/shared/contracts/skills';
import { CHERRYIN_SKILLS_URL } from '@/shared/utils/cherryinSkills';

const DEFAULT_LIST_LIMIT = 20;
const CATALOG_PAGE_LIMIT = 100;
const MAX_CATALOG_PAGES = 50;

const localizedText = z.object({ en: z.string(), zh: z.string().nullable() });
export const cherryinSkillSchema = z.object({
  id: z.string().min(1).max(200),
  name: localizedText,
  description: localizedText,
  domain: z
    .string()
    .optional()
    .transform((value) => value?.trim() || 'Other'),
  author: z.string(),
  version: z.string(),
  tags: z.array(z.string()),
  mobileSupport: z.enum(['supported', 'unsupported']),
  downloads: z.number().int().nonnegative(),
  hasPackage: z.boolean(),
  packageSize: z.number().int().nonnegative().nullable(),
  githubRepoUrl: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value?.trim() || null),
  sourceUrl: z.string().nullable(),
  icon: z
    .string()
    .nullable()
    .optional()
    .transform((value) => value?.trim() || null),
});
const pageSchema = z.object({
  items: z.array(cherryinSkillSchema),
  pagination: z.object({
    offset: z.number().int().nonnegative(),
    limit: z.number().int().min(1).max(100),
    hasMore: z.boolean(),
  }),
});

export type CherryinSkillClient = ReturnType<typeof createCherryinSkillClient>;

export function createCherryinSkillClient() {
  const client = createHttpClient({ baseUrl: CHERRYIN_SKILLS_URL, timeoutMs: 15_000 });

  async function list(input: CherryinSkillQuery, signal?: AbortSignal) {
    const offset = input.offset ?? 0;
    const limit = input.limit ?? DEFAULT_LIST_LIMIT;
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      (input.query?.length ?? 0) > 200
    )
      throw new SkillsError('source-invalid', 'Invalid marketplace query.');
    try {
      const { data } = await client.request<unknown>({
        method: 'GET',
        path: '/api/skills',
        query: {
          q: input.query?.trim() || undefined,
          sort: 'popular',
          offset,
          limit,
        },
        credentials: 'omit',
        signal,
        maxResponseBytes: 2 * 1024 * 1024,
      });
      const page = pageSchema.parse(data);
      if (page.pagination.offset !== offset || (page.pagination.hasMore && !page.items.length))
        throw new Error('Invalid CherryIN pagination.');
      return {
        items: page.items,
        nextOffset: page.pagination.hasMore ? offset + page.pagination.limit : null,
      };
    } catch (error) {
      signal?.throwIfAborted();
      throw new SkillsError('search-unavailable', 'CherryIN could not load its catalog.', {
        cause: error,
      });
    }
  }

  async function listAll(
    options?: { onProgress?: (items: CherryinSkill[]) => void },
    signal?: AbortSignal,
  ): Promise<CherryinSkill[]> {
    const items = new Map<string, CherryinSkill>();
    let offset = 0;
    for (let pageCount = 0; pageCount < MAX_CATALOG_PAGES; pageCount += 1) {
      const page = await list({ offset, limit: CATALOG_PAGE_LIMIT }, signal);
      for (const item of page.items) items.set(item.id, item);
      if (page.nextOffset === null) break;
      // Surface the first page immediately on cold starts without reshuffling categories on every page.
      if (pageCount === 0) options?.onProgress?.([...items.values()]);
      offset = page.nextOffset;
    }
    return [...items.values()];
  }

  async function detail(id: string, signal?: AbortSignal): Promise<CherryinSkillDetail> {
    try {
      const { data } = await client.request<unknown>({
        method: 'GET',
        path: `/api/skills/${encodeURIComponent(id)}`,
        credentials: 'omit',
        signal,
        maxResponseBytes: 2 * 1024 * 1024,
      });
      const skill = cherryinSkillSchema.extend({ longDescription: localizedText }).parse(data);
      if (skill.id !== id) throw new Error('Unexpected CherryIN skill identity.');
      return skill;
    } catch (error) {
      signal?.throwIfAborted();
      throw new SkillsError('source-unreachable', 'CherryIN could not load this Skill.', {
        cause: error,
      });
    }
  }

  return { list, listAll, detail, client };
}
