import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { cacheService } from '@/frontend/data/CacheService';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

import { type FileWorkspaceAddress, useFileWorkspace } from '../useFileWorkspace';

const defaultFolder = {
  id: '00000000-0000-7000-8000-000000000001',
  parentId: null,
  name: 'Reports',
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
} satisfies FileFolder;
const otherFolder = { ...defaultFolder, id: '00000000-0000-7000-8000-000000000002', name: 'Notes' };
const mockChange = jest.fn();
const mockRefetch = jest.fn();
const mockQuery = jest.fn();
let workspace: ReturnType<typeof useFileWorkspace>;
let renderer: ReactTestRenderer | undefined;

jest.mock('@/frontend/data', () => ({
  useCache: jest.requireActual('@/frontend/data/hooks/useCache').useCache,
  useQuery: (...args: unknown[]) => mockQuery(...args),
  useMutation: () => ({ trigger: mockChange }),
}));

function Probe({ address }: { address: FileWorkspaceAddress }) {
  const result = useFileWorkspace(address);
  useLayoutEffect(() => {
    workspace = result;
  }, [result]);
  return null;
}

function show(address: FileWorkspaceAddress) {
  act(() => {
    const view = <Probe address={address} />;
    if (renderer) renderer.update(view);
    else renderer = create(view);
  });
}

const draft = { workspaceDraftId: 'draft-1', defaultFolderId: defaultFolder.id };

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  cacheService.set('chat.draft_workspace.draft-1', null);
  cacheService.set('chat.draft_workspace.none', null);
  jest.clearAllMocks();
});

function queries(
  inherited: { data?: FileFolder | null; isLoading?: boolean; error?: Error },
  binding?: FileFolder,
) {
  mockQuery.mockImplementation((path: string, { enabled }: { enabled?: boolean }) => ({
    refetch: mockRefetch,
    ...(path === '/files/folders'
      ? { data: [defaultFolder, otherFolder] }
      : enabled
        ? path === '/files/workspace'
          ? { data: binding }
          : inherited
        : {}),
  }));
}

it.each([
  { detail: { isLoading: true }, unavailable: false },
  { detail: { data: null }, unavailable: false },
  {
    detail: { data: defaultFolder, error: new Error('Could not refresh folder') },
    unavailable: false,
  },
  { detail: { data: { ...defaultFolder, deletedAt: 2 } }, unavailable: true },
])(
  'keeps unconfirmed or trashed defaults out of attachment destinations ($detail)',
  ({ detail, unavailable }) => {
    queries(detail);
    show(draft);

    expect(workspace.folderId).toBe(defaultFolder.id);
    expect(workspace.activeFolderId).toBeNull();
    expect(workspace.isDefaultUnavailable).toBe(unavailable);
    expect(workspace.defaultFolderError).toBe('error' in detail ? detail.error : undefined);
    expect(workspace.folders.data).toEqual([defaultFolder, otherFolder]);
    expect(workspace.error).toBeUndefined();
    expect(mockQuery).toHaveBeenCalledWith('/files/folders/:id', {
      enabled: true,
      params: { id: defaultFolder.id },
      queryKey: ['/files/folders', { folderId: defaultFolder.id }],
    });
  },
);

it('inherits an active folder until the draft explicitly selects a folder or None', async () => {
  queries({ data: defaultFolder });
  show(draft);
  expect(workspace.activeFolderId).toBe(defaultFolder.id);
  expect(workspace.hasDraftOverride).toBe(false);

  await act(() => workspace.select(otherFolder.id));
  expect(workspace.activeFolderId).toBe(otherFolder.id);
  expect(workspace.hasDraftOverride).toBe(true);
  expect(workspace.workspace).toEqual(otherFolder);

  await act(() => workspace.select(null));
  expect(workspace.folderId).toBeNull();
  expect(workspace.activeFolderId).toBeNull();
  expect(workspace.hasDraftOverride).toBe(true);
  expect(mockChange).not.toHaveBeenCalled();

  show({ ...draft, workspaceDraftId: 'draft-2' });
  expect(workspace.activeFolderId).toBe(defaultFolder.id);
});

it('ignores legacy strings and the no-draft cache key', () => {
  cacheService.set('chat.draft_workspace.draft-1', 'old-folder-id' as never);
  cacheService.set('chat.draft_workspace.none', { folderId: null });
  queries({ data: defaultFolder });
  show(draft);
  expect(workspace.activeFolderId).toBe(defaultFolder.id);
  show({ defaultFolderId: defaultFolder.id });
  expect(workspace.activeFolderId).toBe(defaultFolder.id);
});

it('uses the existing Session binding even if an Agent default is available', async () => {
  queries({ data: defaultFolder }, { ...otherFolder, deletedAt: 2 });
  show({ ...draft, sessionId: 'session-1' });
  expect(workspace.folderId).toBe(otherFolder.id);
  expect(workspace.activeFolderId).toBeNull();
  expect(mockQuery).toHaveBeenCalledWith(
    '/files/folders/:id',
    expect.objectContaining({ enabled: false }),
  );
  await act(() => workspace.select(null));
  expect(mockChange).toHaveBeenCalledWith({
    params: { id: 'session-1' },
    body: { folderId: null },
  });
});
