import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import {
  ActionMenu,
  Button,
  Glyph,
  OptionPickerBottomSheet,
  useToast,
  type MenuItem,
  MessageActions,
} from '@cherrystudio/ui/components';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { useMessageSelectionAction, type MessageListItem } from '@/frontend/components/Message';
import {
  answerLabels,
  hasInteractiveAnswer,
  projectAnswer,
} from '@/frontend/components/Message/interactive/text';
import type { AssistantMessageActionId } from '@/shared/data/types/assistantMessageToolbar';
import { APP_LANGUAGES, type AppLanguage } from '@/shared/utils/languages';

import { useMessageSpeech } from '../../../voice/useMessageSpeech';
import {
  useAssistantMessageActions,
  useAssistantMessageActionsState,
  useIsMessageCopied,
  useMessageActionsBusy,
} from '../context/AssistantMessageActionsProvider';
import { useChatMessageRow } from '../context/ChatMessageRowContext';
import { useMessageTranslation } from '../translation/MessageTranslationProvider';
import {
  copyAssistantMessageText,
  hasCopyableAssistantMessageText,
} from '../utils/copyAssistantMessageText';
import {
  hasSpeakableAssistantMessageText,
  speechAssistantMessageText,
} from '../utils/speechAssistantMessageText';
import { MessageToolbarButton, type MessageToolbarAction } from './MessageToolbarButton';

type AssistantMessageToolbarProps = {
  message: MessageListItem;
};

/** Shared policy and handlers for the inline toolbar and the embedded list's action sheet. */
function useAssistantToolbarActions(message: MessageListItem, chooseLanguage: () => void) {
  const { t, i18n } = useTranslation();
  const busy = useMessageActionsBusy();
  const selection = useMessageSelectionAction();
  const { toast } = useToast();
  const { isAssistantToolbarEnabled, speechSource, toolbarConfig } =
    useAssistantMessageActionsState();
  const { canRetry, canAnswerWith, canEditAnswer, isEditAnswerUnavailable } = useChatMessageRow(
    message.id,
  );
  const {
    answerWithModel,
    editAnswer,
    copyAssistantMessage,
    deleteMessageTurn,
    forkFromAssistantMessage,
    getSpeechContext,
    retryAssistantMessage,
    shareAssistantMessage,
    openToolbarManager,
  } = useAssistantMessageActions();
  const translation = useMessageTranslation(message);
  const isSettled = isAssistantToolbarEnabled && message.status !== 'pending';
  const canCopy = useMemo(
    () => isSettled && hasCopyableAssistantMessageText(message.data.parts ?? []),
    [isSettled, message.data.parts],
  );
  const canReadAloud = useMemo(
    () =>
      isSettled &&
      hasSpeakableAssistantMessageText(message.data.parts ?? [], message.data.citationSources),
    [isSettled, message.data.parts, message.data.citationSources],
  );
  const getSpeechText = useCallback(
    () => speechAssistantMessageText(message.data.parts ?? [], message.data.citationSources),
    [message.data.parts, message.data.citationSources],
  );
  const speech = useMessageSpeech(message.id, getSpeechText, getSpeechContext, speechSource);
  const isSpeechPreparing = speech.phase === 'preparing';
  const isCopied = useIsMessageCopied(message.id);
  // Turn-scoped, so a row with no turn — synthetic, or not yet reserved — has
  // nothing to delete.
  const turnId = message.turnId;
  const sessionId = !message.imageGeneration ? message.agentSessionId : undefined;
  const canQuote = useMemo(
    () =>
      isSettled &&
      !!sessionId &&
      !!selection &&
      message.status === 'success' &&
      hasInteractiveAnswer(message.data.parts ?? []),
    [isSettled, sessionId, selection, message.status, message.data.parts],
  );
  if (!isSettled) return null;

  const parts = message.data.parts ?? [];
  // Read after the tap. Dragging a chart or editing a count never needs to
  // invalidate the toolbar or replace the stored assistant message.
  const current = () =>
    sessionId
      ? projectAnswer(
          parts,
          message.id,
          {
            sessionId,
            labels: answerLabels(t, i18n.resolvedLanguage ?? i18n.language),
          },
          'plain',
        )
      : undefined;
  const copy = (notifySuccess?: true) =>
    void copyAssistantMessage({
      messageId: message.id,
      text: copyAssistantMessageText(parts, message.data.citationSources, current()?.replacements),
      ...(notifySuccess ? { notifySuccess } : {}),
    });

  const hasTranslation = translation ? translation.state.status !== 'idle' : false;
  const actions: Partial<Record<AssistantMessageActionId, AssistantAction>> = {
    ...(canCopy
      ? {
          copy: {
            id: 'copy',
            label: t(isCopied ? 'chat.messageActions.copied' : 'common.copy'),
            icon: isCopied ? 'check' : 'copy',
            tone: isCopied ? 'success' : 'muted',
            transition: isCopied ? 'copied' : 'copy',
            onPress: () => copy(),
            testID: 'assistant-message-copy',
          },
        }
      : {}),
    ...(canReadAloud || speech.phase !== 'idle'
      ? {
          readAloud: {
            id: 'readAloud',
            label: t(
              isSpeechPreparing
                ? 'voice.speech.preparingStop'
                : speech.isSpeaking
                  ? 'voice.speech.stop'
                  : 'voice.speech.start',
            ),
            icon: isSpeechPreparing ? 'spinner' : speech.isSpeaking ? 'stop' : 'volume',
            tone: speech.phase === 'playing' ? 'primary' : speech.isSpeaking ? 'default' : 'muted',
            transition: speech.phase,
            busy: isSpeechPreparing,
            onPress: speech.toggle,
            testID: 'assistant-message-read-aloud',
          },
        }
      : {}),
    ...(retryAssistantMessage && canRetry
      ? {
          retry: {
            id: 'retry',
            disabled: busy,
            label: t(
              message.status === 'success' ? 'chat.messageActions.regenerate' : 'common.retry',
            ),
            icon: 'retry',
            onPress: () => retryAssistantMessage({ messageId: message.id }),
            testID: 'assistant-message-retry',
          },
        }
      : {}),
    ...(answerWithModel && canAnswerWith
      ? {
          answerWith: {
            id: 'answerWith',
            disabled: busy,
            label: t('chat.messageActions.answerWith'),
            icon: 'at',
            onPress: () => answerWithModel({ messageId: message.id }),
            testID: 'assistant-message-answer-with',
          },
        }
      : {}),
    ...(forkFromAssistantMessage
      ? {
          fork: {
            id: 'fork',
            label: t('chat.messageActions.fork'),
            icon: 'fork',
            onPress: () => forkFromAssistantMessage({ messageId: message.id }),
            testID: 'assistant-message-fork',
          },
        }
      : {}),
    ...(editAnswer && canEditAnswer
      ? {
          edit: {
            id: 'edit',
            label: t('chat.messageActions.editAnswerAction'),
            disabled: busy || isEditAnswerUnavailable,
            icon: 'edit',
            onPress: () => editAnswer({ messageId: message.id }),
            testID: 'assistant-message-edit',
          },
        }
      : {}),
    ...(translation
      ? {
          translate: {
            id: 'translate',
            label: t(
              hasTranslation
                ? translation.state.visible
                  ? 'chat.translation.hide'
                  : 'chat.translation.show'
                : 'chat.translation.translate',
            ),
            icon: 'translate',
            tone: hasTranslation && translation.state.visible ? 'default' : 'muted',
            onPress: () => {
              if (hasTranslation) {
                translation.store.toggle(translation.source);
              } else {
                Keyboard.dismiss();
                chooseLanguage();
              }
            },
            testID: 'assistant-message-translate',
          },
        }
      : {}),
    share: {
      id: 'share',
      label: t('chat.messageActions.share'),
      icon: 'share',
      onPress: () => shareAssistantMessage({ messageId: message.id }),
      testID: 'assistant-message-share',
    },
    ...(deleteMessageTurn && turnId
      ? {
          delete: {
            id: 'delete',
            destructive: true,
            disabled: busy,
            label: t('common.delete'),
            onPress: () => deleteMessageTurn({ turnId, messageId: message.id }),
          },
        }
      : {}),
  };
  const quoteResult: MenuItem | undefined =
    canQuote && selection
      ? {
          id: 'quote-result',
          group: 'actions',
          label: t('chat.interactive.quote'),
          onPress: () => {
            const text = current()?.quote;
            if (text) selection.onPress({ messageId: message.id, text });
            else toast.show({ label: t('chat.interactive.incomplete') });
          },
        }
      : undefined;
  const pinned = toolbarConfig.pinned.flatMap((id): MessageToolbarAction[] => {
    const action = actions[id];
    if (!action?.icon) return [];
    return [
      {
        ...action,
        icon: action.icon,
        label: action.busy ? t('voice.speech.stop') : action.label,
      },
    ];
  });
  const menuItems: MenuItem[] = toolbarConfig.overflow.flatMap((id) => {
    const action = actions[id];
    if (!action) return [];
    return [
      {
        id,
        label: action.label,
        disabled: action.disabled,
        destructive: action.destructive,
        group: 'actions',
        onPress: id === 'copy' ? () => copy(true) : action.onPress,
      },
    ];
  });
  if (quoteResult) menuItems.unshift(quoteResult);
  if (openToolbarManager) {
    menuItems.push({
      group: 'manage',
      id: 'manage',
      label: t('chat.messageActions.manage'),
      onPress: openToolbarManager,
    });
  }

  const more = {
    id: 'more',
    icon: 'more' as const,
    label: t('common.more'),
    testID: 'assistant-message-more',
  };
  return { pinned, more, menuItems, translation };
}

type AssistantAction = Omit<MenuItem, 'icon'> & Partial<MessageToolbarAction>;

/** Both renderers share placement, disabled states, menu entries and the language picker. */
export function useAssistantToolbar(message: MessageListItem) {
  const { t } = useTranslation();
  const [languagePicker, setLanguagePicker] = useState<{ messageId: string; open: boolean } | null>(
    null,
  );
  if (languagePicker && languagePicker.messageId !== message.id) setLanguagePicker(null);
  const toolbar = useAssistantToolbarActions(message, () =>
    setLanguagePicker({ messageId: message.id, open: true }),
  );
  if (!toolbar) return null;
  const { translation } = toolbar;
  const picker =
    translation && languagePicker?.messageId === message.id ? (
      <OptionPickerBottomSheet<AppLanguage | ''>
        onClose={() =>
          setLanguagePicker((current) =>
            current?.messageId === message.id ? { ...current, open: false } : current,
          )
        }
        onClosed={() =>
          setLanguagePicker((current) =>
            current && !current.open && current.messageId === message.id ? null : current,
          )
        }
        onValueChange={(language) => {
          if (language) void translation.store.start(translation.source, language);
        }}
        open={languagePicker.open}
        options={APP_LANGUAGES}
        selectedValue=""
        size="large"
        testID="message-translation-language-picker"
        title={t('chat.translation.translate')}
      />
    ) : null;
  return { ...toolbar, picker };
}

export const AssistantMessageToolbar = memo(function AssistantMessageToolbar({
  message,
}: AssistantMessageToolbarProps) {
  const toolbar = useAssistantToolbar(message);
  if (!toolbar) return null;
  return (
    <MessageActions testID="assistant-message-toolbar">
      {toolbar.pinned.map((action) => (
        <MessageToolbarButton key={action.id} action={action} messageId={message.id} />
      ))}
      <ActionMenu items={toolbar.menuItems}>
        <Button
          accessibilityLabel={toolbar.more.label}
          icon={<Glyph icon={EllipsisIcon} size="message" tone="muted" />}
          size="xs"
          testID={toolbar.more.testID}
          variant="ghost"
        />
      </ActionMenu>
      {toolbar.picker}
    </MessageActions>
  );
});
