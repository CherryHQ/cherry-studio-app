import { NavigationContext } from 'expo-router/react-navigation';
import {
  type ContextType,
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler } from 'react-native';

import { useHideFloatingDock } from '@/frontend/appShell/navigationShell/state';
import type { TextKey } from '@/frontend/i18n';

import { areAllSelected, toggleSelection } from '../selection';

// A list body describes how the shared selection toolbar should act on its own
// data: which ids "select all" covers, how to delete the selected ones, and the
// delete-dialog copy. Each body registers this while it is mounted so the shell's
// generic toolbar stays free of any topic/painting specifics.
export type SelectionSource = {
  canDeleteSelected?: (ids: readonly string[]) => boolean | Promise<boolean>;
  copy: {
    deleteFailed: TextKey;
    deleteMessage: 'agent.selection.deleteMessage' | 'library.selection.deleteMessage';
    deleteTitle: TextKey;
  };
  deleteSelected: (ids: readonly string[]) => Promise<void>;
  getAllIds: () => readonly string[];
};

type SelectionState = {
  isDeletionPending: boolean;
  isEditing: boolean;
  pendingDeletionIds: PendingDeletionIdsByScope;
  selectedIds: ReadonlySet<string>;
};

type SelectionActions = {
  beginDeletion: (scope: string, ids: readonly string[]) => void;
  enterEditing: () => void;
  exitEditing: () => void;
  finishDeletion: (scope: string, ids: readonly string[]) => void;
  selectIds: (ids: readonly string[]) => void;
  toggleAll: (allIds: readonly string[]) => void;
  toggleId: (id: string) => void;
};

type PendingDeletionIdsByScope = Record<string, ReadonlySet<string>>;

type RegisterSelectionSource = (scope: string, source: SelectionSource | undefined) => void;

const SelectionStateContext = createContext<SelectionState | null>(null);
const SelectionActionsContext = createContext<SelectionActions | null>(null);
const RegisterSourceContext = createContext<RegisterSelectionSource | null>(null);
const SelectionSourcesContext = createContext<Record<string, SelectionSource> | null>(null);
const FALLBACK_NAVIGATION_CONTEXT = createContext<
  ContextType<typeof NavigationContext> | undefined
>(undefined);

const emptyIdSet: ReadonlySet<string> = new Set();

type SelectionProviderProps = PropsWithChildren<{
  enabled?: boolean;
  onEditingChange?: (isEditing: boolean) => void;
}>;

export function SelectionProvider({
  children,
  enabled = true,
  onEditingChange,
}: SelectionProviderProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const reportedEditingRef = useRef(false);
  if (!enabled && isEditing) {
    setIsEditing(false);
    setSelectedIds(new Set());
  }
  const [pendingDeletionIds, setPendingDeletionIds] = useState<PendingDeletionIdsByScope>(
    () => ({}),
  );
  const [sources, setSources] = useState<Record<string, SelectionSource>>({});
  const isDeletionPending = Object.values(pendingDeletionIds).some((ids) => ids.size > 0);
  const navigation = use(NavigationContext ?? FALLBACK_NAVIGATION_CONTEXT);
  useHideFloatingDock(isEditing);

  const enterEditing = useCallback(() => {
    if (!enabled || isDeletionPending) {
      return;
    }

    reportedEditingRef.current = true;
    setIsEditing(true);
    onEditingChange?.(true);
  }, [enabled, isDeletionPending, onEditingChange]);

  const exitEditing = useCallback(() => {
    reportedEditingRef.current = false;
    setIsEditing(false);
    setSelectedIds(new Set());
    onEditingChange?.(false);
  }, [onEditingChange]);

  useEffect(() => {
    if (reportedEditingRef.current !== isEditing) {
      reportedEditingRef.current = isEditing;
      onEditingChange?.(isEditing);
    }
  }, [isEditing, onEditingChange]);

  useEffect(() => {
    if (!isEditing) return;

    let subscription: ReturnType<typeof BackHandler.addEventListener> | undefined;
    const attach = () => {
      if (!subscription) {
        subscription = BackHandler.addEventListener('hardwareBackPress', () => {
          exitEditing();
          return true;
        });
      }
    };
    const detach = () => {
      if (!subscription) return;
      const current = subscription;
      subscription = undefined;
      current.remove();
    };

    if (
      !navigation ||
      typeof navigation.isFocused !== 'function' ||
      typeof navigation.addListener !== 'function'
    ) {
      attach();
      return detach;
    }

    if (navigation.isFocused()) {
      attach();
    }
    const unsubscribeFocus = navigation.addListener('focus', attach);
    const unsubscribeBlur = navigation.addListener('blur', detach);

    return () => {
      unsubscribeFocus();
      unsubscribeBlur();
      detach();
    };
  }, [exitEditing, isEditing, navigation]);

  const beginDeletion = useCallback(
    (scope: string, ids: readonly string[]) => {
      if (ids.length === 0) {
        return;
      }

      setPendingDeletionIds((current) => {
        const nextScopeIds = new Set(current[scope] ?? emptyIdSet);
        const previousSize = nextScopeIds.size;

        for (const id of ids) {
          nextScopeIds.add(id);
        }

        return nextScopeIds.size === previousSize ? current : { ...current, [scope]: nextScopeIds };
      });
      reportedEditingRef.current = false;
      setIsEditing(false);
      setSelectedIds(new Set());
      onEditingChange?.(false);
    },
    [onEditingChange],
  );

  const finishDeletion = useCallback((scope: string, ids: readonly string[]) => {
    setPendingDeletionIds((current) => {
      const nextScopeIds = new Set(current[scope] ?? emptyIdSet);
      let changed = false;

      for (const id of ids) {
        changed = nextScopeIds.delete(id) || changed;
      }

      return changed ? { ...current, [scope]: nextScopeIds } : current;
    });
  }, []);

  useEffect(
    () => () => {
      onEditingChange?.(false);
    },
    [onEditingChange],
  );

  const toggleId = useCallback((id: string) => {
    setSelectedIds((current) => toggleSelection(current, id));
  }, []);

  const selectIds = useCallback((ids: readonly string[]) => {
    setSelectedIds(new Set(ids));
  }, []);

  const toggleAll = useCallback((allIds: readonly string[]) => {
    setSelectedIds((current) => (areAllSelected(current, allIds) ? new Set() : new Set(allIds)));
  }, []);

  const registerSource = useCallback((scope: string, source: SelectionSource | undefined) => {
    setSources((current) => {
      if (current[scope] === source) {
        return current;
      }

      const next = { ...current };
      if (source) {
        next[scope] = source;
      } else {
        delete next[scope];
      }
      return next;
    });
  }, []);

  const stateValue = useMemo(
    () => ({ isDeletionPending, isEditing, pendingDeletionIds, selectedIds }),
    [isDeletionPending, isEditing, pendingDeletionIds, selectedIds],
  );
  const actionsValue = useMemo(
    () => ({
      beginDeletion,
      enterEditing,
      exitEditing,
      finishDeletion,
      selectIds,
      toggleAll,
      toggleId,
    }),
    [beginDeletion, enterEditing, exitEditing, finishDeletion, selectIds, toggleAll, toggleId],
  );

  return (
    <SelectionActionsContext value={actionsValue}>
      <SelectionStateContext value={stateValue}>
        <RegisterSourceContext value={registerSource}>
          <SelectionSourcesContext value={sources}>{children}</SelectionSourcesContext>
        </RegisterSourceContext>
      </SelectionStateContext>
    </SelectionActionsContext>
  );
}

export function useSelectionState() {
  const context = use(SelectionStateContext);

  if (!context) {
    throw new Error('useSelectionState must be used within SelectionProvider');
  }

  return context;
}

export function useSelectionActions() {
  const context = use(SelectionActionsContext);

  if (!context) {
    throw new Error('useSelectionActions must be used within SelectionProvider');
  }

  return context;
}

export function usePendingDeletionIds(scope: string): ReadonlySet<string> {
  return useSelectionState().pendingDeletionIds[scope] ?? emptyIdSet;
}

// `registerSource` lives in its own context with a stable reference, so a body
// registering its source never re-renders the body itself. If it did, an
// unstable source object would feed setState straight back into its own effect
// and loop forever ("Maximum update depth exceeded").
function useRegisterSource() {
  const context = use(RegisterSourceContext);

  if (!context) {
    throw new Error('useRegisterSource must be used within SelectionProvider');
  }

  return context;
}

// A list body calls this while mounted to expose its selection behavior to the
// shell. The source is keyed by scope so a shell hosting several bodies can
// address the active one.
export function useRegisterSelectionSource(scope: string, source: SelectionSource) {
  const registerSource = useRegisterSource();

  useEffect(() => {
    registerSource(scope, source);
    return () => registerSource(scope, undefined);
  }, [registerSource, scope, source]);
}

export function useSelectionSource(scope: string): SelectionSource | undefined {
  const context = use(SelectionSourcesContext);

  if (!context) {
    throw new Error('useSelectionSource must be used within SelectionProvider');
  }

  return context[scope];
}
