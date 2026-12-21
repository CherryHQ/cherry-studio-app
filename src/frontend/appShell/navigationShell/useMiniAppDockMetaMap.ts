import { useEffect, useMemo, useState } from 'react';

import { useOptionalBackendModule } from '@/frontend/data';
import { parseMiniAppDockTabId } from '@/shared/data/preference/preferenceSchema';
import { resolveLocalizedText, type MiniAppRecord } from '@/shared/miniApp';

import type { DockItemMeta } from './dockItem';

const EMPTY_META = new Map<string, DockItemMeta>();

/**
 * Loads icon/label metadata only when at least one MiniApp is pinned to the bottom dock
 * and a `BackendProvider` is mounted (keeping isolated navigation tests dependency-free).
 */
export function useMiniAppDockMetaMap(
  ids: readonly string[],
  locale: string,
): ReadonlyMap<string, DockItemMeta> {
  const miniApps = useOptionalBackendModule('miniApps');
  const hasPinnedMiniApp = ids.some((id) => parseMiniAppDockTabId(id) !== null);
  const [records, setRecords] = useState<readonly MiniAppRecord[] | null>(null);

  useEffect(() => {
    if (!miniApps || !hasPinnedMiniApp) return;
    let cancelled = false;
    const load = () => {
      void miniApps.list().then(
        (items) => {
          if (!cancelled) setRecords(items);
        },
        () => {
          /* Non-fatal: dock falls back to generic MiniApp icon and title. */
        },
      );
    };
    load();
    const unsubscribe = miniApps.subscribe(load);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [hasPinnedMiniApp, miniApps]);

  return useMemo(() => {
    if (!hasPinnedMiniApp || !records) return EMPTY_META;
    const map = new Map<string, DockItemMeta>();
    for (const app of records) {
      map.set(app.id, {
        label: resolveLocalizedText(app.manifest.name, locale) || app.id,
        iconUri: app.iconDataUrl,
      });
    }
    return map;
  }, [hasPinnedMiniApp, locale, records]);
}
