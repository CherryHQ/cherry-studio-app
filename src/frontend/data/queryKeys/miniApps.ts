export const miniAppQueryKeys = {
  all: ['miniApps'] as const,
  lists: () => ['miniApps', 'list'] as const,
  list: (options?: { pinnedOnly?: boolean; search?: string }) =>
    ['miniApps', 'list', options?.pinnedOnly ?? false, options?.search ?? ''] as const,
  detail: (appId: string) => ['miniApps', 'detail', appId] as const,
  sourceFiles: () => ['miniApps', 'sourceFile'] as const,
  bySourceFile: (fileEntryId: string) => ['miniApps', 'sourceFile', fileEntryId] as const,
  versions: (appId: string) => ['miniApps', 'versions', appId] as const,
  mutations: (appId: string) => ['miniApps', 'mutations', appId] as const,
};
