import { Transcript, Typography } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { chatRouteParams } from '@/frontend/appShell/navigation/chat';
import { useAgentSession } from '@/frontend/hooks/agent';

type ChatForkOriginDividerProps = {
  sourceSessionId: string;
};

export function useForkOrigin(sourceSessionId: string) {
  const { t } = useTranslation();
  const router = useRouter();
  const source = useAgentSession(sourceSessionId);
  const title = source.data?.name?.trim();

  const openSource = useCallback(() => {
    // The chat screen's pathname is always '/', so returning to the source is a
    // param swap; pushing would stack a second copy of the screen we came from.
    router.setParams(
      chatRouteParams({
        kind: 'session',
        sessionId: sourceSessionId,
      }),
    );
  }, [router, sourceSessionId]);

  return { title, openSource, label: t('chat.fork.openSource') };
}

export function ChatForkOriginDivider({ sourceSessionId }: ChatForkOriginDividerProps) {
  const { title, openSource, label } = useForkOrigin(sourceSessionId);
  // Deleting the source clears the lineage column, but this fork can render in
  // the window before that invalidation lands. A divider that names nothing,
  // or that leads to a session the user can no longer open, is worse than none.
  if (!title) {
    return null;
  }

  return (
    <Transcript.SourceDivider
      accessibilityLabel={label}
      onPress={openSource}
      testID="chat-fork-origin"
    >
      {/* Every translated fragment is wrapped in Text so the title remains an
            independently constrained flex item without fixing the locale's word order. */}
      <Trans
        components={{
          label: <Typography.Description fit="fixed" numberOfLines={1} />,
          origin: <Transcript.SourceTitle testID="chat-fork-origin-title" />,
          suffix: <Typography.Description fit="fixed" numberOfLines={1} />,
        }}
        i18nKey="chat.fork.origin"
        parent={null}
        values={{ title }}
      />
    </Transcript.SourceDivider>
  );
}
