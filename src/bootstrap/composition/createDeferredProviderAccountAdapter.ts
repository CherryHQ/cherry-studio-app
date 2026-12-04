import type { ProviderAccountAdapter } from '@/backend/services/providers/account/providerAccountAdapter';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';

/** Defers the runtime's account adapter (and its OAuth SDKs) until account work first needs it. */
export function createDeferredProviderAccountAdapter(
  resolve: () => ProviderAccountAdapter | undefined,
) {
  let store: Parameters<ProviderAccountAdapter['configure']>[0];
  let adapter: ProviderAccountAdapter | undefined;
  let stopped = false;
  const get = () => {
    if (adapter) return adapter;
    // A stopped host must not create a fresh adapter that could still clear credentials.
    if (stopped) throw new ProviderAccountError('cancelled');
    const candidate = resolve();
    candidate?.configure(store);
    return (adapter = candidate);
  };
  const port: ProviderAccountAdapter = {
    configure: (providers) => {
      store = providers;
      adapter?.configure(providers);
    },
    getCapabilities: (provider) =>
      stopped && !adapter ? undefined : get()?.getCapabilities(provider),
    getStatus: (id) => get()!.getStatus(id),
    refresh: (id) => get()!.refresh(id),
    signIn: (id, interaction) =>
      get()?.signIn(id, interaction) ?? Promise.reject(new ProviderAccountError('cancelled')),
    logout: async (id) => get()?.logout(id),
    stop: async () => {
      stopped = true;
      await adapter?.stop();
    },
  };
  return { port, prepare: get };
}
