import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useBackendModule } from '@/frontend/data';
import { usePreference } from '@/frontend/data/hooks';
import { ChatBackgroundSchema, type ChatBackground } from '@/shared/contracts/profile';

export function useChatBackground() {
  const [saved] = usePreference('ui.chat.background');
  return usePhoto(saved);
}

export function useSidebarBackground(followOverride?: boolean) {
  const [sidebar] = usePreference('ui.sidebar.background');
  const [chat] = usePreference('ui.chat.background');
  const followsChat = sidebar?.followsChat === true;
  const background = usePhoto((followOverride ?? followsChat) ? chat : (sidebar?.photo ?? null));
  return { ...background, followsChat };
}

function usePhoto(saved: ChatBackground | null) {
  const profile = useBackendModule('profile');
  const background = useMemo(() => ChatBackgroundSchema.safeParse(saved).data, [saved]);
  const fileName = background?.fileName;
  const { data: uri, isLoading } = useQuery({
    enabled: Boolean(fileName),
    queryKey: ['chat-background', fileName],
    queryFn: async () => (fileName && (await profile.resolveChatBackground(fileName))) || null,
    retry: false,
  });
  const photo = useMemo(
    () => (uri && background ? { uri, ...background } : undefined),
    [background, uri],
  );

  return { photo, hasSelection: saved != null, isLoading };
}
