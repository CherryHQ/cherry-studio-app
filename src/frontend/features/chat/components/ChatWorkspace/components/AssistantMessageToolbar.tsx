import AtSignIcon from '@cherrystudio/app-icons/icons/at-sign';
import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import LanguagesIcon from '@cherrystudio/app-icons/icons/languages';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import SplitIcon from '@cherrystudio/app-icons/icons/split';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import Volume2Icon from '@cherrystudio/app-icons/icons/volume-2';
import {
  ActionMenu,
  Button,
  OptionPickerBottomSheet,
  Spinner,
  type MenuItem,
  Glyph,
  MessageActions,
  VersionStepper,
  type ButtonProps,
} from '@cherrystudio/ui/components';
import { useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { MorphSlot } from '@cherrystudio/ui/motion';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import type { MessageListItem } from '@/frontend/components/Message';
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

type AssistantMessageToolbarProps = {
  message: MessageListItem;
};

/**
 * The shared preference chooses placement; each message still owns action availability.
 */
export const AssistantMessageToolbar = memo(function AssistantMessageToolbar({
  message,
}: AssistantMessageToolbarProps) {
  const { t } = useTranslation();
  const [languagePicker, setLanguagePicker] = useState<{ messageId: string; open: boolean } | null>(
    null,
  );
  if (languagePicker && languagePicker.messageId !== message.id) setLanguagePicker(null);
  const hasOpenedLanguagePicker = languagePicker?.messageId === message.id;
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
  if (!isSettled) {
    return null;
  }

  const copy = (notifySuccess?: true) =>
    void copyAssistantMessage({
      messageId: message.id,
      text: copyAssistantMessageText(message.data.parts ?? [], message.data.citationSources),
      ...(notifySuccess ? { notifySuccess } : {}),
    });

  const hasTranslation = translation ? translation.state.status !== 'idle' : false;
  const actions: Partial<Record<AssistantMessageActionId, AssistantToolbarAction>> = {
    ...(canCopy
      ? {
          copy: {
            id: 'copy',
            label: t(isCopied ? 'chat.messageActions.copied' : 'common.copy'),
            icon: (
              <MorphSlot centered slotKey={isCopied ? 'copied' : 'copy'} key={message.id}>
                {isCopied ? (
                  <Glyph icon={CheckIcon} size="message" tone="success" />
                ) : (
                  <Glyph icon={CopyIcon} size="message" tone="muted" />
                )}
              </MorphSlot>
            ),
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
            icon: (
              <MorphSlot centered slotKey={speech.phase} key={message.id}>
                {isSpeechPreparing ? (
                  <Spinner
                    accessibilityElementsHidden
                    accessible={false}
                    color="foreground"
                    importantForAccessibility="no-hide-descendants"
                    size="sm"
                  />
                ) : speech.isSpeaking ? (
                  <Glyph
                    icon={SquareIcon}
                    size="message"
                    tone={speech.phase === 'playing' ? 'primary' : 'default'}
                  />
                ) : (
                  <Glyph icon={Volume2Icon} size="message" tone="muted" />
                )}
              </MorphSlot>
            ),
            onPress: speech.toggle,
            testID: 'assistant-message-read-aloud',
          },
        }
      : {}),
    ...(retryAssistantMessage && canRetry
      ? {
          retry: {
            id: 'retry',
            label: t(
              message.status === 'success' ? 'chat.messageActions.regenerate' : 'common.retry',
            ),
            icon: <Glyph icon={RotateCcwIcon} size="message" tone="muted" />,
            onPress: () => retryAssistantMessage({ messageId: message.id }),
            testID: 'assistant-message-retry',
          },
        }
      : {}),
    ...(answerWithModel && canAnswerWith
      ? {
          answerWith: {
            id: 'answerWith',
            label: t('chat.messageActions.answerWith'),
            icon: <Glyph icon={AtSignIcon} size="message" tone="muted" />,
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
            icon: <Glyph icon={SplitIcon} size="message" tone="muted" />,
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
            disabled: isEditAnswerUnavailable,
            icon: <Glyph icon={PencilIcon} size="message" tone="muted" />,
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
            icon: (
              <Glyph
                icon={LanguagesIcon}
                size="message"
                tone={hasTranslation && translation.state.visible ? 'default' : 'muted'}
              />
            ),
            onPress: () => {
              if (hasTranslation) {
                translation.store.toggle(translation.source);
              } else {
                Keyboard.dismiss();
                setLanguagePicker({ messageId: message.id, open: true });
              }
            },
            testID: 'assistant-message-translate',
          },
        }
      : {}),
    share: {
      id: 'share',
      label: t('chat.messageActions.share'),
      icon: <Glyph icon={ShareIcon} size="message" tone="muted" />,
      onPress: () => shareAssistantMessage({ messageId: message.id }),
      testID: 'assistant-message-share',
    },
    ...(deleteMessageTurn && turnId
      ? {
          delete: {
            id: 'delete',
            destructive: true,
            disabled: false,
            label: t('common.delete'),
            onPress: () => deleteMessageTurn({ turnId, messageId: message.id }),
          },
        }
      : {}),
  };
  const menuItems: MenuItem[] = toolbarConfig.overflow.flatMap((id) => {
    const action = actions[id];
    if (!action) return [];
    const { icon: _icon, testID: _testID, ...item } = action;
    return [
      {
        ...item,
        group: 'actions',
        onPress: id === 'copy' ? () => copy(true) : item.onPress,
      },
    ];
  });
  if (openToolbarManager) {
    menuItems.push({
      group: 'manage',
      id: 'manage',
      label: t('chat.messageActions.manage'),
      onPress: openToolbarManager,
    });
  }

  return (
    <MessageActions testID="assistant-message-toolbar">
      {toolbarConfig.pinned.map((id) => {
        const action = actions[id];
        return action ? (
          <PinnedAssistantAction
            key={id}
            action={action}
            isBusyConstrained={isBusyConstrained(id)}
            preparingLabel={
              id === 'readAloud' && isSpeechPreparing ? t('voice.speech.stop') : undefined
            }
          />
        ) : null;
      })}
      <AssistantOverflowMenu items={menuItems} label={t('common.more')} />
      <AssistantVersionStepper message={message} />
      {translation && hasOpenedLanguagePicker ? (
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
      ) : null}
    </MessageActions>
  );
});

type AssistantToolbarAction = Omit<MenuItem, 'icon'> & {
  icon?: ButtonProps['icon'];
  testID?: string;
};

function isBusyConstrained(id: string) {
  return id === 'retry' || id === 'answerWith' || id === 'edit' || id === 'delete';
}

function PinnedAssistantAction({
  action,
  isBusyConstrained,
  preparingLabel,
}: {
  action: AssistantToolbarAction;
  isBusyConstrained: boolean;
  preparingLabel?: string;
}) {
  const busy = useMessageActionsBusy(isBusyConstrained);
  return (
    <Button
      accessibilityLabel={preparingLabel ?? action.label}
      accessibilityState={preparingLabel ? { busy: true } : undefined}
      disabled={busy || action.disabled}
      icon={action.icon}
      onPress={action.onPress}
      size="xs"
      testID={action.testID}
      variant="ghost"
    />
  );
}

function AssistantOverflowMenu({ items, label }: { items: MenuItem[]; label: string }) {
  const busy = useMessageActionsBusy(items.some(({ id }) => isBusyConstrained(id)));
  const visibleItems = busy
    ? items.map((item) => (isBusyConstrained(item.id) ? { ...item, disabled: true } : item))
    : items;
  return (
    <ActionMenu items={visibleItems}>
      <Button
        accessibilityLabel={label}
        icon={<Glyph icon={EllipsisIcon} size="message" tone="muted" />}
        size="xs"
        testID="assistant-message-more"
        variant="ghost"
      />
    </ActionMenu>
  );
}

/** Inline `< 1/N >` version switcher inside `MessageActions` when sibling answers exist. */
function AssistantVersionStepper({ message }: { message: MessageListItem }) {
  const { t, i18n } = useTranslation();
  const { selectBranch } = useAssistantMessageActions();
  const preserveReadingPosition = useMessageListDisclosureToggle();
  const siblings = message.branch?.siblings;
  if (!siblings || siblings.length <= 1 || !selectBranch) {
    return null;
  }

  const index = Math.max(
    0,
    siblings.findIndex((sibling) => sibling.id === message.id),
  );
  const locale = i18n?.resolvedLanguage ?? i18n?.language;
  const previous = siblings[index - 1];
  const next = siblings[index + 1];
  const show = (targetId: string) => {
    preserveReadingPosition();
    void selectBranch({ messageId: message.id, targetId });
  };

  return (
    <VersionStepper
      countLabel={`${(index + 1).toLocaleString(locale)}/${siblings.length.toLocaleString(locale)}`}
      current={index + 1}
      nextLabel={t('chat.branch.next')}
      onNext={next ? () => show(next.id) : undefined}
      onPrevious={previous ? () => show(previous.id) : undefined}
      pageLabel={t('chat.branch.answerVersionPage', { index: index + 1, total: siblings.length })}
      previousLabel={t('chat.branch.previous')}
      testID="assistant-version"
      total={siblings.length}
    />
  );
}
