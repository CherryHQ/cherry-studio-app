import { loggerService } from '@logger';
import * as z from 'zod';

import { createHttpClient } from '@/backend/services/http';
import type { DualSlotSnapshotSlot } from '@/backend/utils/dualSlotSnapshot';
import { raceAbort } from '@/backend/utils/raceAbort';
import type {
  CherryinSkill,
  CherryinSkillDetail,
  SkillMarketplaceCatalogSnapshot,
} from '@/shared/contracts/skillMarketplace';
import { SkillsError, type SkillListing } from '@/shared/contracts/skills';
import { cherryinSkillUrl, parseCherryinSkillUrl } from '@/shared/utils/cherryinSkills';

import type { CherryinSkillClient } from './cherryinSkillClient';
import type { createCherryinSkillSource } from './cherryinSkillSource';
import {
  hasSkillMarketplaceSnapshotSlot,
  readCherryinCatalogSnapshot,
  readPopularSkillsSnapshot,
  type StoredSkillMarketplaceSnapshot,
  writeCherryinCatalogSnapshot,
  writePopularSkillsSnapshot,
} from './skillMarketplaceSnapshot';
import type { createGithubSkillSource, SkillSourceCandidate } from './skillSources';

const logger = loggerService.withContext('SkillMarketplace');
const segment = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/);
const listingsSchema = z.object({
  skills: z.array(
    z.object({
      source: z.string(),
      skillId: z.string(),
      name: z.string(),
      installs: z.number().optional().catch(undefined),
    }),
  ),
});
const SEARCH_LIMIT = 20;
const POPULAR_LIMIT = 50;
const DETAIL_CACHE_TTL_MS = 10 * 60_000;
const MAX_DETAIL_CACHE_ENTRIES = 64;

export type SkillMarketplace = ReturnType<typeof createSkillMarketplace>;

function toPublicSnapshot<TItem>(
  snapshot: StoredSkillMarketplaceSnapshot<TItem>,
): SkillMarketplaceCatalogSnapshot<TItem> {
  return { fetchedAt: snapshot.fetchedAt, items: snapshot.items };
}

function createCachedCatalogStore<TItem>({
  fetchItems,
  hasPersistedSlot,
  label,
  lifetime,
  readSnapshot,
  writeSnapshot,
}: {
  fetchItems: (onProgress: (items: TItem[]) => void, signal: AbortSignal) => Promise<TItem[]>;
  hasPersistedSlot: (slot: DualSlotSnapshotSlot) => boolean;
  label: string;
  lifetime: AbortController;
  readSnapshot: () => Promise<StoredSkillMarketplaceSnapshot<TItem> | null>;
  writeSnapshot: (
    items: TItem[],
    previous: StoredSkillMarketplaceSnapshot<TItem> | null,
  ) => Promise<StoredSkillMarketplaceSnapshot<TItem>>;
}) {
  let cachedSnapshot: StoredSkillMarketplaceSnapshot<TItem> | null = null;
  let memoryOnlyCatalog: SkillMarketplaceCatalogSnapshot<TItem> | null = null;
  let pendingRead: Promise<StoredSkillMarketplaceSnapshot<TItem> | null> | null = null;
  let pendingRefresh: Promise<SkillMarketplaceCatalogSnapshot<TItem>> | null = null;
  const progressListeners = new Set<(items: TItem[]) => void>();

  function dropClearedDiskCache() {
    if (cachedSnapshot && !hasPersistedSlot(cachedSnapshot.slot)) {
      cachedSnapshot = null;
    }
  }

  function readStoredSnapshot(): Promise<StoredSkillMarketplaceSnapshot<TItem> | null> {
    dropClearedDiskCache();
    if (cachedSnapshot) return Promise.resolve(cachedSnapshot);
    if (!pendingRead) {
      pendingRead = readSnapshot()
        .then((snapshot) => {
          if (!lifetime.signal.aborted) {
            cachedSnapshot = snapshot;
          }
          return snapshot;
        })
        .finally(() => {
          pendingRead = null;
        });
    }
    return pendingRead;
  }

  return {
    async readCached(): Promise<SkillMarketplaceCatalogSnapshot<TItem> | null> {
      lifetime.signal.throwIfAborted();
      dropClearedDiskCache();
      if (cachedSnapshot) return toPublicSnapshot(cachedSnapshot);
      if (memoryOnlyCatalog) return memoryOnlyCatalog;
      const snapshot = await readStoredSnapshot();
      return snapshot ? toPublicSnapshot(snapshot) : null;
    },
    refresh(
      options?: { onProgress?: (items: TItem[]) => void },
      signal?: AbortSignal,
    ): Promise<SkillMarketplaceCatalogSnapshot<TItem>> {
      lifetime.signal.throwIfAborted();
      signal?.throwIfAborted();
      const listener = options?.onProgress;
      if (listener) progressListeners.add(listener);
      if (!pendingRefresh) {
        pendingRefresh = (async () => {
          const previous = await readStoredSnapshot();
          lifetime.signal.throwIfAborted();
          const items = await fetchItems((partial) => {
            for (const notify of progressListeners) notify(partial);
          }, lifetime.signal);
          lifetime.signal.throwIfAborted();
          const fallbackSnapshot: SkillMarketplaceCatalogSnapshot<TItem> = {
            fetchedAt: Math.max(Date.now(), (previous?.fetchedAt ?? 0) + 1),
            items,
          };
          if (items.length > 0 || !previous?.items.length) {
            try {
              const stored = await writeSnapshot(items, previous);
              lifetime.signal.throwIfAborted();
              cachedSnapshot = stored;
              memoryOnlyCatalog = null;
              return toPublicSnapshot(stored);
            } catch (error) {
              lifetime.signal.throwIfAborted();
              logger.warn(`Could not persist ${label}; keeping refreshed copy in memory`, {
                error,
              });
            }
          }
          cachedSnapshot = null;
          memoryOnlyCatalog = fallbackSnapshot;
          return fallbackSnapshot;
        })().finally(() => {
          pendingRefresh = null;
          progressListeners.clear();
        });
      }
      const pending = pendingRefresh;
      const raced = signal ? raceAbort(pending, signal) : pending;
      if (!listener) return raced;
      return raced.finally(() => {
        progressListeners.delete(listener);
      });
    },
    async dispose() {
      const active = [pendingRead, pendingRefresh].filter(Boolean);
      if (active.length) await Promise.allSettled(active);
      cachedSnapshot = null;
      memoryOnlyCatalog = null;
      progressListeners.clear();
    },
  };
}

/** Catalog-only discovery, with acquisition delegated to each package source. */
export function createSkillMarketplace(
  github: ReturnType<typeof createGithubSkillSource>,
  cherryin?: { client: CherryinSkillClient; source: ReturnType<typeof createCherryinSkillSource> },
) {
  const lifetime = new AbortController();
  const skillsSh = createHttpClient({ baseUrl: 'https://skills.sh', timeoutMs: 15_000 });
  const detailCache = new Map<string, { detail: CherryinSkillDetail; expiresAt: number }>();

  async function resolveUrl(raw: string, signal?: AbortSignal): Promise<SkillSourceCandidate[]> {
    let url: URL;
    try {
      url = new URL(raw.trim());
    } catch {
      throw new SkillsError('source-invalid', 'Provide a CherryIN, skills.sh, or GitHub URL.');
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.port)
      throw new SkillsError('source-invalid', 'Only public HTTPS Skill pages are supported.');
    if (parseCherryinSkillUrl(raw)) {
      if (!cherryin) throw new SkillsError('source-invalid', 'CherryIN is unavailable.');
      return cherryin.source.resolveUrl(raw, signal);
    }
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const [owner, repo, kind, ref, ...rest] = parts;
    if (
      (url.hostname === 'skills.sh' || url.hostname === 'www.skills.sh') &&
      parts.length === 3 &&
      segment.safeParse(owner).success &&
      segment.safeParse(repo).success
    ) {
      return github.resolveRepository(owner!, repo!, { name: kind }, signal);
    }
    if (url.hostname === 'raw.githubusercontent.com' && parts.length >= 4) {
      return [
        await github.resolveUrl(
          `https://github.com/${owner}/${repo}/blob/${parts.slice(2).map(encodeURIComponent).join('/')}`,
          signal,
        ),
      ];
    }
    if (url.hostname !== 'github.com' || !owner || !repo)
      throw new SkillsError('source-invalid', 'This Skill source is not supported.');
    if (parts.length === 2)
      return github.resolveRepository(owner, repo.replace(/\.git$/, ''), {}, signal);
    if (kind === 'blob' && url.pathname.endsWith('/SKILL.md'))
      return [await github.resolveUrl(url.origin + url.pathname, signal)];
    if (kind === 'tree' && ref)
      return github.resolveRepository(owner, repo, { ref, directory: rest.join('/') }, signal);
    throw new SkillsError(
      'source-invalid',
      'Provide a GitHub repository, Skill directory, or SKILL.md link.',
    );
  }

  async function listings(
    request: { path: string; query?: Record<string, string> },
    signal?: AbortSignal,
  ): Promise<SkillListing[]> {
    let data: unknown;
    try {
      ({ data } = await skillsSh.request<unknown>({
        method: 'GET',
        ...request,
        signal,
        maxResponseBytes: 512 * 1024,
      }));
    } catch (error) {
      signal?.throwIfAborted();
      throw new SkillsError('search-unavailable', 'skills.sh could not be reached.', {
        cause: error,
      });
    }
    const parsed = listingsSchema.safeParse(data);
    if (!parsed.success)
      throw new SkillsError('search-unavailable', 'skills.sh returned an unexpected response.');
    return parsed.data.skills.flatMap(({ source, skillId, name, installs }) => {
      const [owner, repo, ...rest] = source.split('/');
      // skills.sh also lists other publishers; only `<owner>/<repo>` sources resolve to packages.
      if (
        rest.length > 0 ||
        !segment.safeParse(owner).success ||
        !segment.safeParse(repo).success ||
        !skillId ||
        skillId.includes('/')
      )
        return [];
      return [{ name, source, url: `https://skills.sh/${source}/${skillId}`, installs }];
    });
  }

  const cherryinStore = createCachedCatalogStore<CherryinSkill>({
    fetchItems: (onProgress, signal) => {
      if (!cherryin) throw new SkillsError('source-unreachable', 'CherryIN is unavailable.');
      return cherryin.client.listAll({ onProgress }, signal);
    },
    hasPersistedSlot: (slot) => hasSkillMarketplaceSnapshotSlot('cherryin', slot),
    label: 'CherryIN catalog',
    lifetime,
    readSnapshot: readCherryinCatalogSnapshot,
    writeSnapshot: writeCherryinCatalogSnapshot,
  });

  const popularStore = createCachedCatalogStore<SkillListing>({
    fetchItems: async (_onProgress, signal) =>
      (await listings({ path: '/api/skills/all-time/0' }, signal)).slice(0, POPULAR_LIMIT),
    hasPersistedSlot: (slot) => hasSkillMarketplaceSnapshotSlot('skills-sh', slot),
    label: 'skills.sh popular catalog',
    lifetime,
    readSnapshot: readPopularSkillsSnapshot,
    writeSnapshot: writePopularSkillsSnapshot,
  });

  return {
    resolveUrl,
    searchSkillsSh: (query: string, signal?: AbortSignal) =>
      listings({ path: '/api/search', query: { q: query, limit: String(SEARCH_LIMIT) } }, signal),
    async search(query: string, signal?: AbortSignal): Promise<SkillListing[]> {
      if (cherryin) {
        // Listings without a package cannot be installed, so they never hide skills.sh results.
        const installable = (await cherryin.client.list({ query }, signal)).items.filter(
          (skill) => skill.hasPackage,
        );
        if (installable.length)
          return installable.map((skill) => ({
            name: skill.name.en || skill.name.zh || skill.id,
            source: `CherryIN · ${skill.author}`,
            url: cherryinSkillUrl(skill.id),
            installs: skill.downloads,
          }));
      }
      return listings(
        { path: '/api/search', query: { q: query, limit: String(SEARCH_LIMIT) } },
        signal,
      );
    },
    readCachedCherryinCatalog: () => cherryinStore.readCached(),
    refreshCherryinCatalog(
      options?: { onProgress?: (items: CherryinSkill[]) => void },
      signal?: AbortSignal,
    ): Promise<SkillMarketplaceCatalogSnapshot<CherryinSkill>> {
      if (!cherryin) throw new SkillsError('source-unreachable', 'CherryIN is unavailable.');
      return cherryinStore.refresh(options, signal);
    },
    async getCherryin(id: string, signal?: AbortSignal) {
      if (!cherryin) throw new SkillsError('source-unreachable', 'CherryIN is unavailable.');
      const now = Date.now();
      const cached = detailCache.get(id);
      if (cached && cached.expiresAt > now) {
        detailCache.delete(id);
        detailCache.set(id, cached);
        return cached.detail;
      }
      const detail = await cherryin.client.detail(id, signal);
      detailCache.delete(id);
      detailCache.set(id, { detail, expiresAt: Date.now() + DETAIL_CACHE_TTL_MS });
      while (detailCache.size > MAX_DETAIL_CACHE_ENTRIES) {
        const oldestKey = detailCache.keys().next().value;
        if (oldestKey === undefined) break;
        detailCache.delete(oldestKey);
      }
      return detail;
    },
    readCachedPopular: () => popularStore.readCached(),
    refreshPopular: (signal?: AbortSignal) => popularStore.refresh(undefined, signal),
    async dispose() {
      lifetime.abort();
      await Promise.allSettled([cherryinStore.dispose(), popularStore.dispose()]);
      detailCache.clear();
    },
  };
}
