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
  MessageActions,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { ContentStack } from '@cherrystudio/ui/layout';
import { MorphSlot } from '@cherrystudio/ui/motion';
import { feedbackDuration, useTransientValue } from '@cherrystudio/ui/utils';
import { useCallback, useMemo, useState } from 'react';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import type { MessageListItem } from '@/frontend/components/Message';
import { useClipboard } from '@/frontend/hooks/useClipboard';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useTranslationLanguageMenu } from '@/frontend/hooks/useTranslationLanguageMenu';
import { useI18n } from '@/frontend/i18n';
import { resolveMessageCitations } from '@/frontend/utils/messageCitations';
import type { CherryMessagePart } from '@/shared/data/types/message';
import type { AppLanguage } from '@/shared/utils/languages';

import { useMessageTranslation } from '../MessageTranslationProvider';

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

type VisibleTranslation = {
  message: MessageListItem;
  translation: NonNullable<ReturnType<typeof useMessageTranslation>>;
};

export function useVisibleTranslation({ message, translation }: VisibleTranslation) {
  const { t } = useI18n();
  const copyToClipboard = useClipboard();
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
  const copiedFeedback = useTransientValue<boolean>(feedbackDuration.copied, copyableText);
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
    const result = await copyToClipboard(copyText);
    reportCopy(copyText, result.status === 'completed');
  };
  const failed = state.status === 'error' || state.status === 'cancelled';
  const running = state.status === 'running';
  const notice =
    running && !state.content
      ? t('chat.translation.translating')
      : failed
        ? t(
            state.status === 'cancelled'
              ? 'chat.translation.cancelled'
              : state.error === 'model-unavailable'
                ? 'translation.error.modelUnavailable'
                : state.error === 'non_streaming_mode_unsupported'
                  ? 'chat.errorPart.message.streamingRequired'
                  : 'translation.error.failed',
          )
        : undefined;
  const action = running
    ? ({
        id: 'translation-cancel',
        icon: 'close',
        label: t('common.cancel'),
        onPress: () => store.cancel(source.messageId),
      } as const)
    : failed
      ? ({
          id: 'translation-retry',
          icon: 'retry',
          label: t('common.retry'),
          onPress: () => {
            if (state.language) void store.start(source, state.language);
          },
        } as const)
      : state.status === 'success'
        ? ({
            id: 'translation-copy',
            icon: isCopied ? 'check' : 'copy',
            tone: isCopied ? 'success' : 'muted',
            label: t(isCopied ? 'chat.messageActions.copied' : 'chat.translation.copy'),
            onPress: () => void copy(),
          } as const)
        : undefined;
  const hide = {
    id: 'translation-hide',
    icon: 'up',
    label: t('chat.translation.hide'),
    onPress: () => store.toggle(source),
  } as const;
  return {
    markdown: state.content ? (resolved?.markdown ?? state.content) : '',
    running,
    notice,
    action,
    hide,
    language: { label: t('chat.translation.switchLanguage'), items },
  };
}

function VisibleMessageTranslation(props: VisibleTranslation) {
  const { markdown, running, notice, action, hide, language } = useVisibleTranslation(props);
  const isCopied = action?.icon === 'check';
  return (
    <BackgroundPressExclusion>
      <ContentStack size="fullWidth" testID="message-translation">
        <MessagePart.Translation>
          {markdown ? <MarkdownText isStreaming={running} markdown={markdown} /> : null}
          {notice ? (
            <Typography.Description accessibilityLiveRegion="polite">
              {notice}
            </Typography.Description>
          ) : null}
          <MessageActions>
            {action && (
              <Button
                accessibilityLabel={action.label}
                icon={
                  action.icon === 'close' ? (
                    <Glyph icon={XIcon} size="message" tone="muted" />
                  ) : action.icon === 'retry' ? (
                    <Glyph icon={RotateCcwIcon} size="message" tone="muted" />
                  ) : (
                    <MorphSlot centered slotKey={isCopied ? 'copied' : 'copy'}>
                      {isCopied ? (
                        <Glyph icon={CheckIcon} size="message" tone="success" />
                      ) : (
                        <Glyph icon={CopyIcon} size="message" tone="muted" />
                      )}
                    </MorphSlot>
                  )
                }
                onPress={action.onPress}
                size="xs"
                testID={action.id === 'translation-copy' ? 'message-translation-copy' : undefined}
                variant="ghost"
              />
            )}
            <ActionMenu items={language.items}>
              <Button
                accessibilityLabel={language.label}
                icon={<Glyph icon={LanguagesIcon} size="message" tone="muted" />}
                size="xs"
                testID="message-translation-language-menu"
                variant="ghost"
              />
            </ActionMenu>
            <Button
              accessibilityLabel={hide.label}
              icon={<Glyph icon={ChevronUpIcon} size="message" tone="muted" />}
              onPress={hide.onPress}
              size="xs"
              testID="message-translation-collapse"
              variant="ghost"
            />
          </MessageActions>
        </MessagePart.Translation>
      </ContentStack>
    </BackgroundPressExclusion>
  );
}
