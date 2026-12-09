import { useCallback } from 'react';

import { useCache, useMutation, useQuery } from '@/frontend/data';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

const emptyFolders: FileFolder[] = [];

export type FileWorkspaceAddress = {
  defaultFolderId?: string | null;
  sessionId?: string;
  workspaceDraftId?: string;
};

export function useFileWorkspace(
  address: FileWorkspaceAddress,
  options?: { loadFolders?: boolean },
) {
  const [draftSelection, setDraftSelection] = useCache(
    `chat.draft_workspace.${address.workspaceDraftId ?? 'none'}`,
  );
  const draftOverride =
    address.workspaceDraftId && draftSelection !== null && typeof draftSelection === 'object'
      ? draftSelection
      : null;
  const inheritedId =
    !address.sessionId && !draftOverride ? (address.defaultFolderId ?? null) : null;
  const inherited = useQuery('/files/folders/:id', {
    enabled: Boolean(inheritedId),
    params: { id: inheritedId ?? '' },
    queryKey: ['/files/folders', { folderId: inheritedId }],
  });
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
  const folderId = address.sessionId
    ? (binding.data?.id ?? null)
    : draftOverride
      ? draftOverride.folderId
      : inheritedId;
  const activeFolderId = address.sessionId
    ? binding.data?.deletedAt === null
      ? binding.data.id
      : null
    : draftOverride
      ? draftOverride.folderId
      : inherited.data?.deletedAt === null && !inherited.error
        ? inherited.data.id
        : null;
  const workspace = address.sessionId
    ? binding.data
    : inheritedId
      ? inherited.data
      : folders.data?.find((folder) => folder.id === folderId);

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
    activeFolderId,
    hasDraftOverride: Boolean(draftOverride),
    isDefaultUnavailable: Boolean(
      inheritedId && inherited.data && inherited.data.deletedAt !== null,
    ),
    defaultFolderError: inheritedId ? inherited.error : undefined,
    isDefaultFolderLoading: Boolean(inheritedId && inherited.isLoading),
    refetchDefaultFolder: inherited.refetch,
    folders,
    availableFolders: folders.data ?? emptyFolders,
    workspace,
    isLoading: folders.isLoading || (Boolean(address.sessionId) && binding.isLoading),
    isSaving: change.isLoading,
    error: binding.error ?? folders.error,
    refetch: () =>
      Promise.all([...(address.sessionId ? [binding.refetch()] : []), folders.refetch()]),
    select,
  };
}
