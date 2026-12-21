import { useFocusEffect } from 'expo-router';
import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';

import type { ConversationMessage } from '@/frontend/appShell/conversation';
import type { MessageListItem } from '@/frontend/components/Message';
import { useApiClient, useBackendModule } from '@/frontend/data';

import { type ChatMessageRowState, useChatMessageRow } from '../context/ChatMessageRowContext';
import {
  localMessageTranslationPersistence,
  remoteMessageTranslationPersistence,
} from './messageTranslationPersistence';
import { messageTranslationSource } from './messageTranslationSource';
import { EMPTY_TRANSLATION, MessageTranslationStore } from './MessageTranslationStore';

const TranslationContext = createContext<MessageTranslationStore | null>(null);
const unsubscribeNothing = () => {};
type ProviderProps = PropsWithChildren<{
  isEnabled: boolean;
  sessionId: string;
  readingAidScope?: string;
  messages: readonly ConversationMessage[];
}>;

export function MessageTranslationProvider(props: ProviderProps) {
  if (!props.isEnabled)
    return <TranslationContext value={null}>{props.children}</TranslationContext>;
  return (
    <SessionTranslationProvider
      key={JSON.stringify([props.readingAidScope, props.sessionId])}
      {...props}
    />
  );
}

function SessionTranslationProvider({
  children,
  sessionId,
  messages,
  readingAidScope,
}: ProviderProps) {
  const translator = useBackendModule('translation');
  const dataApi = useApiClient();
  const [store] = useState(
    () =>
      new MessageTranslationStore(
        translator,
        readingAidScope
          ? remoteMessageTranslationPersistence(readingAidScope)
          : localMessageTranslationPersistence(dataApi, sessionId),
      ),
  );
  useFocusEffect(useCallback(() => () => store.cancelAll(), [store]));
  useLayoutEffect(() => {
    store.reconcile(messages);
  }, [messages, store]);
  return <TranslationContext value={store}>{children}</TranslationContext>;
}

/** Both the toolbar action and its content subscribe to this message alone. */
export function visibleTranslationSource(
  message: MessageListItem,
  row?: Pick<ChatMessageRowState, 'completeness' | 'messageState'>,
) {
  if (row?.completeness === 'partial' || (row?.messageState && row.messageState !== 'success'))
    return;
  return messageTranslationSource(message);
}

const noRevision = () => 0;
const subscribeNothing = () => unsubscribeNothing;

export function useTranslationWindow() {
  const store = useMessageTranslationStore();
  const revision = useSyncExternalStore(
    store?.subscribeWindow ?? subscribeNothing,
    store?.getRevision ?? noRevision,
  );
  return useMemo(() => ({ store, revision }), [store, revision]);
}

export function useMessageTranslation(message: MessageListItem) {
  const store = useMessageTranslationStore();
  const row = useChatMessageRow(message.id);
  const source = store ? visibleTranslationSource(message, row) : undefined;
  const subscribe = useCallback(
    (listener: () => void) =>
      store && source ? store.subscribe(source.messageId, listener) : unsubscribeNothing,
    [source, store],
  );
  const getSnapshot = useCallback(
    () => (store && source ? store.get(source) : EMPTY_TRANSLATION),
    [source, store],
  );
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return store && source ? { state, source, store } : undefined;
}

/** Share actions read a snapshot on demand without subscribing to streamed text. */
export function useMessageTranslationStore() {
  return use(TranslationContext);
}
