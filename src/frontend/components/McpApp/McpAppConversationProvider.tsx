import { Button, Dialog } from '@cherrystudio/ui/components';
import {
  createContext,
  type PropsWithChildren,
  use,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

import { useComposerActions, useComposerMeta } from '@/frontend/components/Composer';
import { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
import type { ComposerAttachmentReady } from '@/frontend/components/Composer/utils/composerAttachments';

type AppContextEntry = { key: string; title: string; text: string };
type AppConversationActions = {
  agentId?: string;
  message(text: string): void;
  addAttachments(attachments: ComposerAttachmentReady[]): void;
  updateContext(key: string, title: string, text: string): void;
  snapshot(): readonly AppContextEntry[];
  consumed(snapshot: readonly AppContextEntry[]): void;
};
const ActionsContext = createContext<AppConversationActions | null>(null);
const EMPTY_ENTRIES: readonly AppContextEntry[] = [];
const PendingContext = createContext(EMPTY_ENTRIES);

/** Scope stays inside one ComposerSessionProvider, including when a draft becomes a session. */
export function McpAppConversationProvider({
  children,
  enabled,
  agentId,
  sessionKey,
}: PropsWithChildren<{ enabled: boolean; agentId?: string; sessionKey?: string | number }>) {
  const { inputRef } = useComposerMeta();
  const { addAttachments } = useComposerActions();
  const [tracker] = useState(() => ({
    key: sessionKey,
    pending: createComposerValue(EMPTY_ENTRIES),
  }));
  const pending = tracker.key === sessionKey ? tracker.pending : createComposerValue(EMPTY_ENTRIES);
  useLayoutEffect(() => {
    tracker.key = sessionKey;
    tracker.pending = pending;
  }, [pending, sessionKey, tracker]);
  const entries = useSyncExternalStore(pending.subscribe, pending.get, pending.get);
  const actions = useMemo<AppConversationActions>(() => {
    return {
      agentId,
      addAttachments,
      message(text) {
        if (tracker.pending !== pending || !inputRef.current)
          throw new Error('The conversation input is unavailable.');
        inputRef.current.insertText(`\n${text}\n`);
      },
      updateContext(key, title, text) {
        const others = pending.get().filter((entry) => entry.key !== key);
        pending.set(text ? [...others.slice(-3), { key, title, text }] : others);
      },
      snapshot: pending.get,
      consumed(snapshot) {
        pending.set(pending.get().filter((entry) => !snapshot.includes(entry)));
      },
    };
  }, [addAttachments, agentId, inputRef, pending, tracker]);
  return (
    <ActionsContext value={enabled ? actions : null}>
      <PendingContext value={entries}>{children}</PendingContext>
    </ActionsContext>
  );
}
export function useMcpAppConversation() {
  return use(ActionsContext);
}

/** Native tool details mount outside the route; retain that route's draft actions. */
export function McpAppConversationBridge({
  children,
  value,
}: PropsWithChildren<{ value: AppConversationActions | null }>) {
  return <ActionsContext value={value}>{children}</ActionsContext>;
}

/** Context is visible and removable before the user sends the next message. */
export function McpAppContextNotice() {
  const entries = use(PendingContext);
  const actions = useMcpAppConversation();
  const { t } = useTranslation();
  const { sessionKey } = useComposerMeta();
  const scope = useMemo(() => ({ sessionKey }), [sessionKey]);
  const [reviewScope, setReviewScope] = useState<typeof scope>();
  if (!actions || !entries.length) return null;
  return (
    <>
      <Button size="sm" variant="ghost" onPress={() => setReviewScope(scope)}>
        {t('mcp.apps.context')}
      </Button>
      <Dialog
        open={reviewScope === scope}
        onOpenChange={(open) => setReviewScope(open ? scope : undefined)}
        title={t('mcp.apps.contextTitle')}
      >
        <ScrollView className="max-h-96" contentContainerClassName="gap-4">
          {entries.map((entry) => (
            <View className="gap-2" key={entry.key}>
              <Text className="text-base font-semibold text-foreground">{entry.title}</Text>
              <Text className="text-sm text-foreground" selectable>
                {entry.text}
              </Text>
              <Button
                variant="secondary"
                onPress={() => actions.updateContext(entry.key, entry.title, '')}
              >
                {t('mcp.apps.removeContext')}
              </Button>
            </View>
          ))}
        </ScrollView>
        <Button onPress={() => setReviewScope(undefined)}>{t('common.ok')}</Button>
      </Dialog>
    </>
  );
}
