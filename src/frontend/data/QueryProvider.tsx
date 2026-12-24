import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type PropsWithChildren, useEffect, useState } from 'react';
import { type AppStateStatus, Platform } from 'react-native';

import { observeAppLifecycle } from '@/frontend/utils/appLifecycle';

export function createMobileQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 1000 * 60 * 10,
        retry: 1,
      },
      mutations: {
        retry: 0,
      },
    },
  });
}

export function QueryProvider({ children }: PropsWithChildren) {
  const [queryClient] = useState(() => createMobileQueryClient());

  useEffect(() => {
    if (Platform.OS === 'web') {
      return;
    }

    const subscription = observeAppLifecycle({ onChange: onAppStateChange });

    return () => {
      subscription.remove();
    };
  }, []);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function onAppStateChange(status: AppStateStatus) {
  focusManager.setFocused(status === 'active');
}
