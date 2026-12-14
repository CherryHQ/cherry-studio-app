import { useProductColorScheme } from '@cherrystudio/ui/utils';
import { useEffect, useState } from 'react';

import type { RemoteAgentAvatar } from '@/shared/contracts/remoteAgent';

import type { ConversationCatalog } from '../contracts';

export function useRemoteAgentAvatarUri(
  avatar: RemoteAgentAvatar | undefined,
  catalog: ConversationCatalog,
): string | undefined {
  const theme = useProductColorScheme();
  const digest =
    theme === 'dark' ? (avatar?.darkDigest ?? avatar?.lightDigest) : avatar?.lightDigest;
  const cachedUri = digest ? catalog.peekAgentAvatarUri?.(digest) : undefined;
  const [resolved, setResolved] = useState<{
    catalog: ConversationCatalog;
    digest: string;
    uri: string;
  }>();

  useEffect(() => {
    if (!digest || cachedUri || !catalog.readAgentAvatar) return;
    const controller = new AbortController();
    void catalog.readAgentAvatar(digest, controller.signal).then((uri) => {
      if (uri && !controller.signal.aborted) setResolved({ catalog, digest, uri });
    });
    return () => controller.abort();
  }, [cachedUri, catalog, digest]);

  return (
    cachedUri ??
    (resolved?.catalog === catalog && resolved.digest === digest ? resolved.uri : undefined)
  );
}
