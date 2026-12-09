import { useQuery } from '@tanstack/react-query';

import { useBackendModule } from '@/frontend/data';

export function useVoiceAccounts() {
  const voice = useBackendModule('voice');
  return useQuery({
    queryKey: ['voice', 'accounts'],
    queryFn: ({ signal }) => voice.listVoiceAccounts({ signal }),
  });
}
