import InfoIcon from '@cherrystudio/app-icons/icons/info';
import LanguagesIcon from '@cherrystudio/app-icons/icons/languages';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  BottomSheet,
  Glyph,
  OptionPickerBottomSheet,
  Section,
  SheetContent,
} from '@cherrystudio/ui/components';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { MessageListItem } from '@/frontend/components/Message';
import { APP_LANGUAGES, type AppLanguage } from '@/shared/utils/languages';

import {
  useAssistantMessageActions,
  useMessageActionsBusy,
} from '../context/AssistantMessageActionsProvider';
import { useChatMessageRow } from '../context/ChatMessageRowContext';
import { copyAssistantMessageText } from '../utils/copyAssistantMessageText';
import { isBusyConstrained, useAssistantToolbarActions } from './AssistantMessageToolbar';
import { LocalMessageUsageDetail } from './MessageUsageDetail';

type Props = { message: MessageListItem; onClose: () => void };

/** One sheet for the pressed message. The transcript and composer stay mounted underneath. */
export function ChatNshActions(props: Props) {
  return props.message.role === 'user' ? (
    <QuestionActions {...props} />
  ) : (
    <AnswerActions {...props} />
  );
}

function Menu({
  children,
  onClose,
  size,
}: {
  children: ReactNode;
  onClose: () => void;
  size: 'compact' | 'large';
}) {
  const { t } = useTranslation();
  return (
    <BottomSheet
      title={t('common.more')}
      open
      onClose={onClose}
      size={size}
      testID="chat-nsh-actions"
    >
      <SheetContent layout="options">
        <Section variant="plain">{children}</Section>
      </SheetContent>
    </BottomSheet>
  );
}

function QuestionActions({ message, onClose }: Props) {
  const { t } = useTranslation();
  const busy = useMessageActionsBusy();
  const row = useChatMessageRow(message.id);
  const { editQuestion, shareAssistantMessage } = useAssistantMessageActions();
  const canEdit =
    row.canEditQuestion && editQuestion && copyAssistantMessageText(message.data.parts ?? []);
  return (
    <Menu size="compact" onClose={onClose}>
      {canEdit ? (
        <Section.Item
          label={t('chat.messageActions.editQuestionAction')}
          leading={<Glyph icon={PencilIcon} size="message" tone="muted" />}
          disabled={busy || row.isEditQuestionUnavailable}
          showChevron={false}
          testID="user-message-edit"
          onPress={() => {
            onClose();
            editQuestion?.({ messageId: message.id });
          }}
        />
      ) : null}
      <Section.Item
        label={t('chat.messageActions.share')}
        leading={<Glyph icon={ShareIcon} size="message" tone="muted" />}
        showChevron={false}
        testID="user-message-share"
        onPress={() => {
          onClose();
          shareAssistantMessage({ messageId: message.id });
        }}
      />
    </Menu>
  );
}

function AnswerActions({ message, onClose }: Props) {
  const { t } = useTranslation();
  const busy = useMessageActionsBusy();
  const [page, setPage] = useState<'actions' | 'language' | 'usage'>('actions');
  const chooseLanguage = () => setPage('language');
  const toolbar = useAssistantToolbarActions(message, chooseLanguage);
  if (!toolbar) return null;
  const { actions, toolbarConfig, translation } = toolbar;
  if (page === 'usage') return <LocalMessageUsageDetail message={message} onClose={onClose} />;
  if (page === 'language' && translation) {
    return (
      <OptionPickerBottomSheet<AppLanguage | ''>
        open
        onClose={onClose}
        onValueChange={(language) => {
          if (language) void translation.store.start(translation.source, language);
          onClose();
        }}
        options={APP_LANGUAGES}
        selectedValue={translation.state.language ?? ''}
        size="large"
        testID="message-translation-language-picker"
        title={t('chat.translation.translate')}
      />
    );
  }
  const order = [...toolbarConfig.pinned, ...toolbarConfig.overflow];
  return (
    <Menu size="large" onClose={onClose}>
      {order.map((id) => {
        const item = actions[id];
        if (!item || id === 'copy' || id === 'retry' || id === 'delete') return null;
        return (
          <Section.Item
            key={id}
            label={item.label}
            testID={item.testID}
            leading={item.icon}
            disabled={item.disabled || (busy && isBusyConstrained(id))}
            showChevron={false}
            onPress={() => {
              if (id !== 'translate' || translation?.state.status !== 'idle') onClose();
              item.onPress();
            }}
          />
        );
      })}
      {translation && translation.state.status === 'running' ? (
        <Section.Item
          label={t('chat.translation.cancel')}
          leading={<Glyph icon={XIcon} size="message" tone="muted" />}
          showChevron={false}
          onPress={() => {
            translation.store.cancel(message.id);
            onClose();
          }}
        />
      ) : null}
      {translation &&
      translation.state.language &&
      (translation.state.status === 'error' || translation.state.status === 'cancelled') ? (
        <Section.Item
          label={t('chat.translation.retry')}
          leading={<Glyph icon={RotateCcwIcon} size="message" tone="muted" />}
          showChevron={false}
          onPress={() => {
            if (translation.state.language)
              void translation.store.start(translation.source, translation.state.language);
            onClose();
          }}
        />
      ) : null}
      {translation && translation.state.status !== 'idle' ? (
        <Section.Item
          label={t('chat.translation.switchLanguage')}
          onPress={chooseLanguage}
          leading={<Glyph icon={LanguagesIcon} size="message" tone="muted" />}
        />
      ) : null}
      <Section.Item
        label={t('chat.messageUsage.title')}
        onPress={() => setPage('usage')}
        leading={<Glyph icon={InfoIcon} size="message" tone="muted" />}
        testID="chat-nsh-usage"
      />
      {actions.delete ? (
        <Section.Item
          label={actions.delete.label}
          destructive
          disabled={busy || actions.delete.disabled}
          leading={<Glyph icon={Trash2Icon} size="message" tone="destructive" />}
          showChevron={false}
          onPress={() => {
            onClose();
            actions.delete?.onPress();
          }}
        />
      ) : null}
    </Menu>
  );
}
