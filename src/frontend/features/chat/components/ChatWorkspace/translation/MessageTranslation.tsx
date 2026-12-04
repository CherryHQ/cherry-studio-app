import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import LanguagesIcon from '@cherrystudio/app-icons/icons/languages';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  ActionMenu,
  BackgroundPressExclusion,
  Button,
  ContextMenuExclusion,
  DisclosureContent,
  MessagePart,
  useToast,
} from '@cherrystudio/ui/components';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import type { MessageListItem } from '@/frontend/components/Message';
import { useTranslationLanguageMenu } from '@/frontend/hooks/useTranslationLanguageMenu';
import { resolveMessageCitations } from '@/frontend/utils/messageCitations';
import type { CherryMessagePart } from '@/shared/data/types/message';
import type { AppLanguage } from '@/shared/utils/languages';

import { useMessageTranslation } from './MessageTranslationProvider';

export function MessageTranslationContent({ message }: { message: MessageListItem }) {
  return <MessageTranslationDisclosure key={message.id} message={message} />;
}

function MessageTranslationDisclosure({ message }: { message: MessageListItem }) {
  const translation = useMessageTranslation(message);
  const shouldShow = translation?.state.visible === true;
  const [presentation, setPresentation] = useState(() => ({
    animateOnMount: !shouldShow,
    isPresent: shouldShow,
  }));
  if (shouldShow && !presentation.isPresent) {
    setPresentation({ animateOnMount: true, isPresent: true });
  } else if (!shouldShow && !presentation.animateOnMount) {
    setPresentation((current) => ({ ...current, animateOnMount: true }));
  }
  if (!shouldShow && !presentation.isPresent) return null;

  return (
    <DisclosureContent
      animateOnMount={presentation.animateOnMount}
      onClosed={
        shouldShow
          ? undefined
          : () => setPresentation((current) => ({ ...current, isPresent: false }))
      }
    >
      {shouldShow ? (
        <VisibleMessageTranslation message={message} translation={translation} />
      ) : null}
    </DisclosureContent>
  );
}

function VisibleMessageTranslation({
  message,
  translation,
}: {
  message: MessageListItem;
  translation: NonNullable<ReturnType<typeof useMessageTranslation>>;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { source, state, store } = translation;
  const onSelect = useCallback(
    (language: AppLanguage) => {
      void store.start(source, language);
    },
    [source, store],
  );
  const items = useTranslationLanguageMenu({
    onSelect,
    selectedLanguage: state.language,
  });
  const sourceParts = message.data.parts ?? [];
  const originalNumbers = resolveMessageCitations(
    sourceParts,
    message.data.citationSources,
  ).sourceNumberById;
  const parts: CherryMessagePart[] = [
    ...sourceParts.filter((part) => part.type !== 'text'),
    { type: 'text', text: state.content },
  ];
  const resolved = resolveMessageCitations(
    parts,
    message.data.citationSources,
    'display',
    originalNumbers,
  ).textByPartIndex.get(parts.length - 1);
  const copy = async () => {
    try {
      await Clipboard.setStringAsync(resolved?.plainText ?? state.content);
      toast.show({ label: t('chat.messageActions.copied'), variant: 'success' });
    } catch {
      toast.show({ label: t('chat.messageActions.copyFailed'), variant: 'danger' });
    }
  };
  return (
    <BackgroundPressExclusion>
      <ContextMenuExclusion className="w-full" testID="message-translation">
        <MessagePart.Translation>
          {state.status === 'running' && !state.content ? (
            <Text className="text-muted-foreground text-sm" accessibilityLiveRegion="polite">
              {t('chat.translation.translating')}
            </Text>
          ) : null}
          {state.content ? (
            <MarkdownText
              isStreaming={state.status === 'running'}
              markdown={resolved?.markdown ?? state.content}
            />
          ) : null}
          {state.status === 'error' || state.status === 'cancelled' ? (
            <Text className="text-muted-foreground text-sm" accessibilityLiveRegion="polite">
              {t(
                state.status === 'cancelled'
                  ? 'chat.translation.cancelled'
                  : state.error === 'model-unavailable'
                    ? 'translation.error.modelUnavailable'
                    : state.error === 'non_streaming_mode_unsupported'
                      ? 'chat.errorPart.message.streamingRequired'
                      : 'translation.error.failed',
              )}
            </Text>
          ) : null}
          <View className="min-h-7 flex-row items-center gap-1">
            {state.status === 'running' ? (
              <Button
                accessibilityLabel={t('common.cancel')}
                icon={<XIcon className="text-muted-foreground" size={15} />}
                onPress={() => translation.store.cancel(translation.source.messageId)}
                size="xs"
                variant="ghost"
              />
            ) : null}
            {state.status === 'error' || state.status === 'cancelled' ? (
              <Button
                accessibilityLabel={t('common.retry')}
                icon={<RotateCcwIcon className="text-muted-foreground" size={15} />}
                onPress={() => {
                  if (state.language)
                    void translation.store.start(translation.source, state.language);
                }}
                size="xs"
                variant="ghost"
              />
            ) : null}
            {state.status === 'success' ? (
              <Button
                accessibilityLabel={t('chat.translation.copy')}
                icon={<CopyIcon className="text-muted-foreground" size={15} />}
                onPress={() => void copy()}
                size="xs"
                testID="message-translation-copy"
                variant="ghost"
              />
            ) : null}
            <ActionMenu items={items}>
              <Button
                accessibilityLabel={t('chat.translation.switchLanguage')}
                icon={<LanguagesIcon className="text-muted-foreground" size={15} />}
                size="xs"
                testID="message-translation-language-menu"
                variant="ghost"
              />
            </ActionMenu>
            <Button
              accessibilityLabel={t('chat.translation.hide')}
              icon={<ChevronUpIcon className="text-muted-foreground" size={15} />}
              onPress={() => translation.store.toggle(translation.source)}
              size="xs"
              testID="message-translation-collapse"
              variant="ghost"
            />
          </View>
        </MessagePart.Translation>
      </ContextMenuExclusion>
    </BackgroundPressExclusion>
  );
}
