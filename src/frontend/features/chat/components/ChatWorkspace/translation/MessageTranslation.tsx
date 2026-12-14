import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import LanguagesIcon from '@cherrystudio/app-icons/icons/languages';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  ActionMenu,
  BackgroundPressExclusion,
  Button,
  DisclosureContent,
  MessagePart,
  useToast,
  Typography,
  Glyph,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { ContentStack } from '@cherrystudio/ui/layout';
import { MorphSlot } from '@cherrystudio/ui/motion';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import type { MessageListItem } from '@/frontend/components/Message';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useTransientValue } from '@/frontend/hooks/useTransientValue';
import { useTranslationLanguageMenu } from '@/frontend/hooks/useTranslationLanguageMenu';
import { resolveMessageCitations } from '@/frontend/utils/messageCitations';
import type { CherryMessagePart } from '@/shared/data/types/message';
import type { AppLanguage } from '@/shared/utils/languages';

import { useMessageTranslation } from './MessageTranslationProvider';

const COPIED_FEEDBACK_DURATION_MS = 1_200;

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
  const { parts: originalParts, citationSources } = message.data;
  const originalNumbers = useMemo(
    () => resolveMessageCitations(originalParts ?? [], citationSources).sourceNumberById,
    [originalParts, citationSources],
  );
  const parts: CherryMessagePart[] = [
    ...(originalParts ?? []).filter((part) => part.type !== 'text'),
    { type: 'text', text: state.content },
  ];
  const resolved = resolveMessageCitations(
    parts,
    message.data.citationSources,
    'display',
    originalNumbers,
  ).textByPartIndex.get(parts.length - 1);
  const copyText = resolved?.plainText ?? state.content;
  const copyableText = state.status === 'success' ? copyText : undefined;
  const copiedFeedback = useTransientValue<boolean>(COPIED_FEEDBACK_DURATION_MS, copyableText);
  const isCopied = copiedFeedback.value === true;
  const reportCopy = useCommittedCallback((text: string, success: boolean) => {
    if (success) {
      if (text === copyableText) copiedFeedback.show(true);
      haptics.success();
    } else {
      if (text === copyableText) copiedFeedback.clear();
      toast.show({ label: t('chat.messageActions.copyFailed'), variant: 'danger' });
    }
  });
  const copy = async () => {
    let success = false;
    try {
      success = await Clipboard.setStringAsync(copyText);
    } catch {
      reportCopy(copyText, false);
      return;
    }
    reportCopy(copyText, success);
  };
  return (
    <BackgroundPressExclusion>
      <ContentStack size="fullWidth" testID="message-translation">
        <MessagePart.Translation>
          {state.status === 'running' && !state.content ? (
            <Typography.Description accessibilityLiveRegion="polite">
              {t('chat.translation.translating')}
            </Typography.Description>
          ) : null}
          {state.content ? (
            <MarkdownText
              isStreaming={state.status === 'running'}
              markdown={resolved?.markdown ?? state.content}
            />
          ) : null}
          {state.status === 'error' || state.status === 'cancelled' ? (
            <Typography.Description accessibilityLiveRegion="polite">
              {t(
                state.status === 'cancelled'
                  ? 'chat.translation.cancelled'
                  : state.error === 'model-unavailable'
                    ? 'translation.error.modelUnavailable'
                    : state.error === 'non_streaming_mode_unsupported'
                      ? 'chat.errorPart.message.streamingRequired'
                      : 'translation.error.failed',
              )}
            </Typography.Description>
          ) : null}
          <View className="min-h-7 flex-row items-center gap-1">
            {state.status === 'running' ? (
              <Button
                accessibilityLabel={t('common.cancel')}
                icon={<Glyph icon={XIcon} size="message" tone="muted" />}
                onPress={() => translation.store.cancel(translation.source.messageId)}
                size="xs"
                variant="ghost"
              />
            ) : null}
            {state.status === 'error' || state.status === 'cancelled' ? (
              <Button
                accessibilityLabel={t('common.retry')}
                icon={<Glyph icon={RotateCcwIcon} size="message" tone="muted" />}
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
                accessibilityLabel={t(
                  isCopied ? 'chat.messageActions.copied' : 'chat.translation.copy',
                )}
                icon={
                  <MorphSlot
                    className="items-center justify-center"
                    slotKey={isCopied ? 'copied' : 'copy'}
                  >
                    {isCopied ? (
                      <Glyph icon={CheckIcon} size="message" tone="success" />
                    ) : (
                      <Glyph icon={CopyIcon} size="message" tone="muted" />
                    )}
                  </MorphSlot>
                }
                onPress={() => void copy()}
                size="xs"
                testID="message-translation-copy"
                variant="ghost"
              />
            ) : null}
            <ActionMenu items={items}>
              <Button
                accessibilityLabel={t('chat.translation.switchLanguage')}
                icon={<Glyph icon={LanguagesIcon} size="message" tone="muted" />}
                size="xs"
                testID="message-translation-language-menu"
                variant="ghost"
              />
            </ActionMenu>
            <Button
              accessibilityLabel={t('chat.translation.hide')}
              icon={<Glyph icon={ChevronUpIcon} size="message" tone="muted" />}
              onPress={() => translation.store.toggle(translation.source)}
              size="xs"
              testID="message-translation-collapse"
              variant="ghost"
            />
          </View>
        </MessagePart.Translation>
      </ContentStack>
    </BackgroundPressExclusion>
  );
}
