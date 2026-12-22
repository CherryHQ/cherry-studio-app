import { createContext, type PropsWithChildren, use } from 'react';

import type { Backend, BackendModule, BackendModuleKey } from '@/shared/contracts';

const BackendContext = createContext<Backend | null>(null);

type BackendProviderProps = PropsWithChildren<{
  backend: Backend;
}>;

export function BackendProvider({ backend, children }: BackendProviderProps) {
  return <BackendContext value={backend}>{children}</BackendContext>;
}

export function useOptionalBackendModule<TKey extends BackendModuleKey>(
  key: TKey,
): BackendModule<TKey> | null {
  const backend = use(BackendContext);
  return backend ? backend[key] : null;
}

export function useBackendModule<TKey extends BackendModuleKey>(key: TKey): BackendModule<TKey> {
  const module = useOptionalBackendModule(key);

  if (!module) {
    throw new Error('useBackendModule must be used within BackendProvider');
  }

  return module;
}
