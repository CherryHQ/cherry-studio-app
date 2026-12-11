import { useRouter } from 'expo-router';
import { useCallback } from 'react';

import { providerSetupHref } from './providerSetupRoute';

/** Opens provider setup while retaining the surface that requested it. */
export function useOpenProviderSetup(returnTo: string) {
  const router = useRouter();

  return useCallback(() => {
    router.push(providerSetupHref(returnTo));
  }, [router, returnTo]);
}
