import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type PropsWithChildren, useEffect, useState } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';

export function createMobileQueryClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 1000 * 60 * 10,
        refetchOnWindowFocus: false,
        retry: 1,
      },
      mutations: {
        retry: 0,
      },
    },
  });

  // OS voice capabilities and installed voices can change in device settings.
  client.setQueryDefaults(['voice'], { refetchOnWindowFocus: true });
  return client;
}

export function QueryProvider({ children }: PropsWithChildren) {
  const [queryClient] = useState(() => createMobileQueryClient());

  useEffect(() => {
    if (Platform.OS === 'web') {
      return;
    }

    const subscription = AppState.addEventListener('change', onAppStateChange);

    return () => {
      subscription.remove();
    };
  }, []);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function onAppStateChange(status: AppStateStatus) {
  focusManager.setFocused(status === 'active');
}
