import { useCallback, useEffect, useRef } from 'react';

import { useCache, useMutation, useQuery } from '@/frontend/data';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

const emptyFolders: FileFolder[] = [];

export type FileWorkspaceAddress = {
  sessionId?: string;
  workspaceDraftId?: string;
  defaultFolderId?: string | null;
};

export function useFileWorkspace(
  address: FileWorkspaceAddress,
  options?: {
    loadFolders?: boolean;
    cleanup?: { agentId: string; clear: () => Promise<void> };
  },
) {
  const [draftSelection, setDraftSelection] = useCache(
    `chat.draft_workspace.${address.workspaceDraftId ?? 'none'}`,
  );
  const draftOverride = address.workspaceDraftId ? draftSelection : null;
  const inheritedId =
    !address.sessionId && !draftOverride ? (address.defaultFolderId ?? null) : null;
  const inherited = useQuery('/files/folders/:id', {
    enabled: Boolean(inheritedId),
    params: { id: inheritedId ?? '' },
    queryKey: ['/files/folders', { folderId: inheritedId }],
  });
  const inheritedDeleted = inherited.data === null && !inherited.error && !inherited.isRefreshing;
  const loadFolders = options?.loadFolders !== false;
  const folders = useQuery('/files/folders', { enabled: loadFolders });
  const binding = useQuery('/files/workspace', {
    enabled: Boolean(address.sessionId),
    query: { sessionId: address.sessionId ?? '' },
  });
  const change = useMutation('PATCH', '/files/workspace/:id', {
    refresh: ['/files/workspace'],
  });
  const changeWorkspace = change.trigger;
  const draftFolderId = draftOverride
    ? draftOverride.folderId
    : inheritedDeleted
      ? null
      : inheritedId;
  const folderId = address.sessionId ? (binding.data?.id ?? null) : draftFolderId;
  const workspace = address.sessionId
    ? binding.data
    : inheritedId
      ? inherited.data
      : folders.data?.find((folder) => folder.id === folderId);

  const attemptedCleanup = useRef<string | undefined>(undefined);
  const cleanupAgentId = options?.cleanup?.agentId;
  const clearDefault = options?.cleanup?.clear;
  useEffect(() => {
    if (!cleanupAgentId || !clearDefault || !inheritedId || !inheritedDeleted) return;
    const key = `${cleanupAgentId}:${inheritedId}`;
    if (attemptedCleanup.current === key) return;
    attemptedCleanup.current = key;
    void clearDefault();
  }, [cleanupAgentId, clearDefault, inheritedDeleted, inheritedId]);

  const select = useCallback(
    async (id: string | null) => {
      if (address.sessionId) {
        await changeWorkspace({ params: { id: address.sessionId }, body: { folderId: id } });
      } else if (address.workspaceDraftId) {
        setDraftSelection({ folderId: id });
      } else {
        throw new Error('A conversation or draft identity is required to associate a workspace.');
      }
    },
    [address.sessionId, address.workspaceDraftId, changeWorkspace, setDraftSelection],
  );

  return {
    address,
    folderId,
    hasDraftOverride: Boolean(draftOverride),
    folders,
    availableFolders: folders.data ?? emptyFolders,
    workspace,
    isLoading:
      folders.isLoading ||
      (Boolean(address.sessionId) && binding.isLoading) ||
      (Boolean(inheritedId) && inherited.isLoading),
    isSaving: change.isLoading,
    error: binding.error ?? folders.error ?? (inheritedId ? inherited.error : undefined),
    refetch: () =>
      Promise.all([
        ...(address.sessionId ? [binding.refetch()] : []),
        ...(inheritedId ? [inherited.refetch()] : []),
        ...(loadFolders ? [folders.refetch()] : []),
      ]),
    select,
  };
}
