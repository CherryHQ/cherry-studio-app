export const miniAppQueryKeys = {
  all: ['mini-apps'] as const,
  list: () => [...miniAppQueryKeys.all, 'list'] as const,
  detail: (appId: string) => [...miniAppQueryKeys.all, 'detail', appId] as const,
  usage: (appId: string) => [...miniAppQueryKeys.all, 'usage', appId] as const,
};
