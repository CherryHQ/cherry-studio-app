import { useAlert, useToast } from '@cherrystudio/ui/components';
import { useSelectionProgress } from '@cherrystudio/ui/motion';
import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { SharedValue } from 'react-native-reanimated';

import {
  type ConversationRef,
  type ConversationSource,
  type ConversationSummary,
  isReplyingListStatus,
} from '@/frontend/appShell/conversation';
import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { areAllSelected, toggleSelection } from '@/frontend/components/Selection';

import { useSidebarPresence } from './hooks/useSidebarPresence';

type SelectionEntry = {
  key: string;
  source: ConversationSource;
  ref: ConversationRef;
  parentKey?: string;
};
type SelectionSnapshot = {
  isSelecting: boolean;
  isDeleting: boolean;
  selectedIds: ReadonlySet<string>;
  deletedIds: ReadonlySet<string>;
  lists: ReadonlyMap<string, readonly string[]>;
};
type SelectionStore = ReturnType<typeof createSelectionStore>;
type SidebarSelection = SelectionStore & {
  progress: SharedValue<number>;
  requestDelete: () => void;
};

const SidebarSelectionContext = createContext<SidebarSelection | null>(null);

function SidebarSelectionPresenceObserver({
  store,
  isSelecting,
}: {
  store: SelectionStore;
  isSelecting: boolean;
}) {
  const isVisible = useSidebarPresence() !== 'closed';
  useEffect(() => {
    if (!isVisible) store.exit();
  }, [isVisible, store]);
  // A permanent sidebar stays mounted under routes the chat pushes, which keep back for themselves.
  useFocusedBackPress(() => store.exit(), isVisible && isSelecting);
  return null;
}

export function SidebarSelectionProvider({
  children,
  scope,
}: PropsWithChildren<{ scope: string }>) {
  const [store] = useState(createSelectionStore);
  const { t } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const isSelecting = useSelectionSnapshot(store, (state) => state.isSelecting);
  const progress = useSelectionProgress(isSelecting);

  // Hiding the sidebar and a different catalog end the selection, not admitted deletions.
  useEffect(() => {
    store.exit();
  }, [scope, store]);

  const requestDelete = useCallback(() => {
    const state = store.getSnapshot();
    const entries = store.selectedEntries();
    if (!state.isSelecting || state.isDeleting || !entries.length) return;
    const hasReplyingLocal = () =>
      entries.some(
        (entry) =>
          entry.ref.source.kind === 'local' &&
          isReplyingListStatus(
            entry.source.catalog.previewSession?.(entry.ref).status?.getSnapshot(),
          ),
      );
    if (hasReplyingLocal()) {
      toast.show({
        label: t('session.selection.deleteBlockedWhileRunning'),
        variant: 'warning',
      });
      return;
    }
    const selection = store.generation();
    const isLocalOnly = entries.every((entry) => entry.ref.source.kind === 'local');
    alert.confirm({
      title: t('session.selection.deleteTitle', { count: entries.length }),
      description: t(
        isLocalOnly ? 'session.selection.trashMessage' : 'session.selection.deleteMessage',
      ),
      confirmLabel: t('common.delete'),
      role: 'destructive',
      onConfirm: () => {
        if (selection !== store.generation() || store.getSnapshot().isDeleting) return;
        if (hasReplyingLocal()) {
          toast.show({
            label: t('session.selection.deleteBlockedWhileRunning'),
            variant: 'warning',
          });
          return;
        }
        store.beginDeletion();
        void (async () => {
          const failed = new Map<string, SelectionEntry>();
          let blockedCount = 0;
          // Local session deletion cancels active turns and writes SQLite; keep admissions serial.
          for (const entry of entries) {
            try {
              if (
                entry.ref.source.kind === 'local' &&
                isReplyingListStatus(
                  entry.source.catalog.previewSession?.(entry.ref).status?.getSnapshot(),
                )
              ) {
                blockedCount += 1;
                failed.set(entry.key, entry);
                continue;
              }
              const remove = entry.source.catalog.previewSession?.(entry.ref).remove;
              if (
                entry.source.state.getSnapshot().availability.state !== 'enabled' ||
                remove?.availability.state !== 'enabled'
              ) {
                failed.set(entry.key, entry);
                continue;
              }
              const result = await remove.execute(undefined);
              if (
                result.state === 'applied' ||
                (result.state === 'rejected' && result.failure.code === 'not-found')
              ) {
                store.confirmDeleted(entry.key);
              } else {
                failed.set(entry.key, entry);
              }
            } catch {
              failed.set(entry.key, entry);
            }
          }
          store.finishDeletion(selection, failed);
          toast.show(
            failed.size
              ? blockedCount > 0 && blockedCount === failed.size
                ? {
                    label: t('session.selection.deleteBlockedWhileRunning'),
                    variant: 'warning',
                  }
                : { label: t('session.selection.deleteFailed'), variant: 'danger' }
              : {
                  label: t('session.selection.deleted', { count: entries.length }),
                  variant: 'success',
                },
          );
        })();
      },
    });
  }, [alert, store, t, toast]);

  const value = useMemo(
    () => ({ ...store, progress, requestDelete }),
    [store, progress, requestDelete],
  );
  return (
    <SidebarSelectionContext value={value}>
      <SidebarSelectionPresenceObserver isSelecting={isSelecting} store={store} />
      {children}
    </SidebarSelectionContext>
  );
}

export function useSidebarSelection() {
  const selection = use(SidebarSelectionContext);
  if (!selection) throw new Error('Sidebar selection requires SidebarSelectionProvider');
  return selection;
}

/** Primitive subscriptions keep a checkmark update local to its row and the footer count. */
export function useSidebarSelectionSnapshot<T extends boolean | number>(
  select: (state: SelectionSnapshot) => T,
) {
  return useSelectionSnapshot(useSidebarSelection(), select);
}

function useSelectionSnapshot<T extends boolean | number>(
  store: SelectionStore,
  select: (state: SelectionSnapshot) => T,
) {
  const getSnapshot = useCallback(() => select(store.getSnapshot()), [select, store]);
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

function createSelectionStore() {
  let state: SelectionSnapshot = {
    isSelecting: false,
    isDeleting: false,
    selectedIds: new Set(),
    deletedIds: new Set(),
    lists: new Map(),
  };
  let generation = 0;
  const entries = new Map<string, SelectionEntry>();
  const promotedRetryIds = new Set<string>();
  const listeners = new Set<() => void>();
  const update = (next: SelectionSnapshot) => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  const shownIds = () =>
    [...new Set([...state.lists.values()].flat())].filter((id) => !state.deletedIds.has(id));
  const updateLists = (lists: SelectionSnapshot['lists']) => {
    const liveIds = new Set([...lists.values()].flat());
    for (const id of entries.keys()) {
      if (!liveIds.has(id)) entries.delete(id);
    }
    const selectedIds = new Set([...state.selectedIds].filter((id) => liveIds.has(id)));
    // Once the refreshed catalog no longer carries a deleted ID, release its hidden mask so
    // restoring the same session from trash in a persistent sidebar renders it again.
    const deletedIds = state.isDeleting
      ? state.deletedIds
      : new Set([...state.deletedIds].filter((id) => liveIds.has(id)));
    for (const id of promotedRetryIds) {
      if (liveIds.has(id) && !entries.get(id)?.parentKey) {
        selectedIds.add(id);
        promotedRetryIds.delete(id);
      }
    }
    update({ ...state, lists, selectedIds, deletedIds });
  };

  return {
    getSnapshot: () => state,
    generation: () => generation,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    shownIds,
    allSelected: () => areAllSelected(state.selectedIds, shownIds()),
    registerList: (
      key: string,
      source: ConversationSource,
      sessions: readonly ConversationSummary[],
    ) => {
      const ids = sessions.flatMap((session) => {
        // Desktop catalogs currently expose no delete action. Never open transcripts to obtain one.
        if (
          source.ref.kind !== 'local' ||
          session.ref.source.kind !== 'local' ||
          source.state.getSnapshot().availability.state !== 'enabled' ||
          source.catalog.previewSession?.(session.ref).remove?.availability.state !== 'enabled'
        )
          return [];
        const selectionKey = JSON.stringify([source.scope, session.ref.sessionId]);
        entries.set(selectionKey, {
          key: selectionKey,
          source,
          ref: session.ref,
          parentKey: session.forkedFromSessionId
            ? JSON.stringify([source.scope, session.forkedFromSessionId])
            : undefined,
        });
        return [selectionKey];
      });
      updateLists(new Map(state.lists).set(key, ids));
      return () => {
        if (state.lists.get(key) !== ids) return;
        const lists = new Map(state.lists);
        lists.delete(key);
        updateLists(lists);
      };
    },
    enter: (id?: string) => {
      if (state.isDeleting || (id && !entries.has(id))) return;
      promotedRetryIds.clear();
      generation++;
      update({ ...state, isSelecting: true, selectedIds: new Set(id ? [id] : []) });
    },
    exit: () => {
      promotedRetryIds.clear();
      generation++;
      if (state.isSelecting || state.selectedIds.size)
        update({ ...state, isSelecting: false, selectedIds: new Set() });
    },
    toggle: (id: string) => {
      if (!state.isSelecting || state.isDeleting || state.deletedIds.has(id) || !entries.has(id))
        return;
      promotedRetryIds.delete(id);
      update({ ...state, selectedIds: toggleSelection(state.selectedIds, id) });
    },
    toggleAll: () => {
      if (!state.isSelecting || state.isDeleting) return;
      const ids = shownIds();
      const clear = areAllSelected(state.selectedIds, ids);
      const selectedIds = new Set(state.selectedIds);
      for (const id of ids) {
        if (clear) {
          selectedIds.delete(id);
          promotedRetryIds.delete(id);
        } else selectedIds.add(id);
      }
      update({ ...state, selectedIds });
    },
    selectedEntries: () => [...state.selectedIds].flatMap((id) => entries.get(id) ?? []),
    beginDeletion: () => update({ ...state, isDeleting: true }),
    confirmDeleted: (id: string) => {
      promotedRetryIds.delete(id);
      const selectedIds = new Set(state.selectedIds);
      selectedIds.delete(id);
      update({ ...state, selectedIds, deletedIds: new Set(state.deletedIds).add(id) });
    },
    finishDeletion: (selection: number, failed: ReadonlyMap<string, SelectionEntry>) => {
      // Deleting a parent promotes surviving forks; their old list may unmount before roots refresh.
      if (generation === selection) {
        for (const entry of failed.values()) {
          const current = entries.get(entry.key);
          if (
            entry.parentKey &&
            state.deletedIds.has(entry.parentKey) &&
            (!current || current.parentKey === entry.parentKey)
          )
            promotedRetryIds.add(entry.key);
        }
      }
      const liveIds = new Set([...state.lists.values()].flat());
      const deletedIds = new Set([...state.deletedIds].filter((id) => liveIds.has(id)));
      const selectedIds = new Set(
        shownIds().filter((id) => failed.has(id) || state.selectedIds.has(id)),
      );
      update({
        ...state,
        deletedIds,
        isDeleting: false,
        ...(generation === selection
          ? { selectedIds, isSelecting: selectedIds.size > 0 || promotedRetryIds.size > 0 }
          : {}),
      });
    },
  };
}
