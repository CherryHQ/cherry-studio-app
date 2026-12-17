import AtSignIcon from '@cherrystudio/app-icons/icons/at-sign';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import LanguagesIcon from '@cherrystudio/app-icons/icons/languages';
import MessageSquareTextIcon from '@cherrystudio/app-icons/icons/message-square-text';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import SplitIcon from '@cherrystudio/app-icons/icons/split';
import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import Volume2Icon from '@cherrystudio/app-icons/icons/volume-2';
import { BottomSheet, ActionEditor, type ActionEditorItem } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import {
  ASSISTANT_TOOLBAR_MAX_PINNED,
  type AssistantMessageActionId,
  type AssistantMessageToolbarConfig,
  isLockedOverflowAction,
  pinAssistantToolbarAction,
  reorderAssistantToolbarZone,
  unpinAssistantToolbarAction,
} from '@/shared/data/types/assistantMessageToolbar';

const ACTION_PRESENTATION = {
  copy: { Icon: CopyIcon, label: 'common.copy' },
  selectText: { Icon: MessageSquareTextIcon, label: 'chat.messageActions.selectText' },
  readAloud: { Icon: Volume2Icon, label: 'voice.speech.start' },
  retry: { Icon: RotateCcwIcon, label: 'chat.messageActions.regenerate' },
  answerWith: { Icon: AtSignIcon, label: 'chat.messageActions.answerWith' },
  fork: { Icon: SplitIcon, label: 'chat.messageActions.manageForkLabel' },
  edit: { Icon: PencilIcon, label: 'chat.messageActions.editAnswerAction' },
  translate: { Icon: LanguagesIcon, label: 'chat.translation.translate' },
  share: { Icon: ShareIcon, label: 'chat.messageActions.share' },
  delete: { Icon: Trash2Icon, label: 'common.delete' },
} as const;

type AssistantToolbarManageSheetProps = {
  config: AssistantMessageToolbarConfig;
  onChange: (config: AssistantMessageToolbarConfig) => void;
  onClose: () => void;
  onClosed?: () => void;
  open: boolean;
};

export function AssistantToolbarManageSheet({
  config,
  onChange,
  onClose,
  onClosed,
  open,
}: AssistantToolbarManageSheetProps) {
  const { t, i18n } = useTranslation();
  const movableOverflowIds = config.overflow.filter((id) => !isLockedOverflowAction(id));
  const isPinnedFull = config.pinned.length >= ASSISTANT_TOOLBAR_MAX_PINNED;
  const counter = `${config.pinned.length}/${ASSISTANT_TOOLBAR_MAX_PINNED}`;
  const locale = i18n?.resolvedLanguage ?? i18n?.language;
  const previewDuration = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'second',
    maximumFractionDigits: 1,
  }).format(2.1);

  function action(id: AssistantMessageActionId, isPinned: boolean): ActionEditorItem {
    const { Icon, label } = ACTION_PRESENTATION[id];
    const name = t(label);
    return {
      id,
      icon: Icon,
      label: name,
      accessibilityLabels: {
        moveDown: t('common.moveDown', { name }),
        moveToTop: t('common.moveToTop'),
        moveUp: t('common.moveUp', { name }),
      },
      toggleLabel: t(
        isPinned
          ? 'chat.messageActions.manageRemoveAccessibility'
          : 'chat.messageActions.manageAddAccessibility',
        { name },
      ),
      toggleMenuLabel: t(
        isPinned ? 'chat.messageActions.manageMoveToMore' : 'chat.messageActions.managePinAction',
      ),
      onToggle: () =>
        onChange(
          isPinned
            ? unpinAssistantToolbarAction(config, id)
            : pinAssistantToolbarAction(config, id),
        ),
    };
  }
  return (
    <BottomSheet
      onClose={onClose}
      onClosed={onClosed}
      open={open}
      size="large"
      testID="assistant-toolbar-manage-sheet"
      title={t('chat.messageActions.manageTitle')}
    >
      <ActionEditor
        counter={counter}
        preview={{
          title: t('chat.messageActions.managePreview'),
          sample: `1.2k · ${previewDuration}`,
          emptyLabel: t('chat.messageActions.managePinnedEmptyHint'),
        }}
        pinned={{
          title: t('chat.messageActions.managePinnedSection'),
          emptyLabel: t('chat.messageActions.managePinnedEmpty'),
          items: config.pinned.map((id) => action(id, true)),
          onReorder: (from, to) =>
            onChange(reorderAssistantToolbarZone(config, 'pinned', from, to)),
        }}
        overflow={{
          title: t('chat.messageActions.manageOverflowSection'),
          canPin: !isPinnedFull,
          limitHint: t('chat.messageActions.managePinnedLimitHint', {
            max: ASSISTANT_TOOLBAR_MAX_PINNED,
          }),
          items: movableOverflowIds.map((id) => action(id, false)),
          onReorder: (from, to) =>
            onChange(reorderAssistantToolbarZone(config, 'overflow', from, to)),
          locked: {
            icon: Trash2Icon,
            label: t('common.delete'),
            description: t('chat.messageActions.manageDeleteLocked'),
            testID: 'toolbar-manage-locked-delete',
          },
        }}
      />
    </BottomSheet>
  );
}
