import {
  BackgroundPressArea,
  BackgroundPressExclusion,
  Button,
  SelectionIndicator,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { EdgeScrim } from '@cherrystudio/ui/materials';
import { memo, type PropsWithChildren, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import type { MessageListItem } from '@/frontend/components/Message';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

import { useChatMessageRow } from '../components/ChatWorkspace/context/ChatMessageRowContext';
import { useChatShareDragRow } from './ChatShareDragSelection';
import {
  useChatShareSelectionActions,
  useChatShareFooterHeight,
  useChatShareSelectionCount,
  useChatShareSelectionState,
  useIsChatMessageSelected,
  useIsChatShareSelecting,
} from './chatShareSelection';

const COMPOSER_VISIBLE_STYLE = { opacity: 1 } as const;
const COMPOSER_HIDDEN_STYLE = { opacity: 0 } as const;

/** Preserve the draft and dock measurement while selection owns the bottom controls. */
export const ChatShareComposerGuard = memo(function ChatShareComposerGuard({
  children,
}: PropsWithChildren) {
  const isSelecting = useIsChatShareSelecting();
  return (
    <View
      accessibilityElementsHidden={isSelecting}
      importantForAccessibility={isSelecting ? 'no-hide-descendants' : 'auto'}
      pointerEvents={isSelecting ? 'none' : 'box-none'}
      className="absolute inset-0"
      style={isSelecting ? COMPOSER_HIDDEN_STYLE : COMPOSER_VISIBLE_STYLE}
    >
      {children}
    </View>
  );
});

export const ChatShareSelectionControls = memo(function ChatShareSelectionControls() {
  const isSelecting = useIsChatShareSelecting();
  return isSelecting ? <ActiveChatShareSelectionControls /> : null;
});

function ActiveChatShareSelectionControls() {
  const { t } = useTranslation();
  const { bottom } = useSafeAreaInsets();
  const background = useThemeColor('chat-background');
  const { backgroundColor: clearBackground } = useResolveClassNames('bg-chat-background/0');
  const { isEditing, isSharing, isSelectingAll, allSelected } = useChatShareSelectionState();
  const { cancelSelection, confirmSelection, toggleAll } = useChatShareSelectionActions();
  const { onHeightChange } = useChatShareFooterHeight();
  const count = useChatShareSelectionCount();
  useFocusedBackPress(cancelSelection, isEditing);
  if (!isEditing) return null;
  return (
    <View
      className="absolute right-0 bottom-0 left-0 px-4 pt-7"
      onLayout={({ nativeEvent }) => onHeightChange(nativeEvent.layout.height)}
      style={{ paddingBottom: Math.max(bottom, 12) }}
    >
      <EdgeScrim
        colors={[clearBackground ?? 'transparent', background, background]}
        locations={[0, 0.38, 1]}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />
      <BackgroundPressExclusion>
        <Inline gap="item">
          <Button
            disabled={isSharing || isSelectingAll}
            loading={isSelectingAll}
            onPress={toggleAll}
            variant="tonal"
            size="footer"
            shape="pill"
          >
            {t(allSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll')}
          </Button>
          <ContentStack size="fill">
            <Button
              disabled={!count || isSharing || isSelectingAll}
              loading={isSharing}
              onPress={confirmSelection}
              size="footer"
              shape="pill"
            >
              {t('common.share')}
            </Button>
          </ContentStack>
        </Inline>
      </BackgroundPressExclusion>
    </View>
  );
}

/** Whole-row selection preserves native body scrolling and stationary text selection. */
export function ChatShareSelectionRow({
  message,
  children,
}: PropsWithChildren<{ message: MessageListItem }>) {
  const isSelecting = useIsChatShareSelecting();
  return isSelecting ? (
    <ActiveMessageSelection message={message}>{children}</ActiveMessageSelection>
  ) : (
    children
  );
}

function ActiveMessageSelection({
  message,
  children,
}: PropsWithChildren<{ message: MessageListItem }>) {
  const { t } = useTranslation();
  const { isSharing, isSelectingAll } = useChatShareSelectionState();
  const { toggleMessage } = useChatShareSelectionActions();
  const selected = useIsChatMessageSelected(message.id);
  const row = useChatMessageRow(message.id);
  const previousSelected = useIsChatMessageSelected(
    row.showsTimestamp ? undefined : row.previousMessageId,
  );
  const nextSelected = useIsChatMessageSelected(
    row.nextShowsTimestamp ? undefined : row.nextMessageId,
  );
  const unavailable =
    row.completeness === 'partial' ||
    row.messageState === 'pending' ||
    row.messageState === 'streaming' ||
    message.status === 'pending';
  const disabled = isSharing || isSelectingAll || (unavailable && !selected);
  const { ref, onLayout } = useChatShareDragRow(message.id, !disabled, row.showsTimestamp);
  return (
    <View
      ref={ref}
      onLayout={onLayout}
      collapsable={false}
      className={
        message.role === 'user' && row.previousMessageId && !(selected && previousSelected)
          ? 'pt-1.5'
          : undefined
      }
    >
      <BackgroundPressArea
        disabled={disabled}
        onPress={() => toggleMessage(message.id)}
        className="flex-row py-3 pr-3 pl-1.5"
      >
        {selected ? (
          <View
            pointerEvents="none"
            className={`absolute inset-0 bg-secondary ${!previousSelected ? 'rounded-t-4xl' : ''} ${!nextSelected ? 'rounded-b-4xl' : ''}`}
          />
        ) : null}
        <BackgroundPressExclusion
          className={
            message.role === 'user'
              ? 'w-10 shrink-0 items-center pt-2'
              : 'w-10 shrink-0 items-center'
          }
        >
          <Pressable
            accessibilityLabel={t('chat.share.selectMessage', {
              role: t(message.role === 'user' ? 'chat.share.user' : 'chat.share.assistant'),
            })}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected, disabled }}
            disabled={disabled}
            hitSlop={8}
            onPress={() => toggleMessage(message.id)}
            testID={`chat-share-select-${message.id}`}
          >
            <SelectionIndicator disabled={disabled} selected={selected} />
          </Pressable>
        </BackgroundPressExclusion>
        <ContentStack size="remaining">
          {message.role === 'assistant' ? (
            <SelectionExcerpt selected={selected}>{children}</SelectionExcerpt>
          ) : (
            children
          )}
        </ContentStack>
      </BackgroundPressArea>
    </View>
  );
}

function SelectionExcerpt({ children, selected }: PropsWithChildren<{ selected: boolean }>) {
  const [isClipped, setIsClipped] = useState(false);
  const limit = 234;
  return (
    <View style={{ maxHeight: limit, overflow: 'hidden' }}>
      <View onLayout={({ nativeEvent }) => setIsClipped(nativeEvent.layout.height > limit)}>
        {children}
      </View>
      {isClipped ? <SelectionExcerptFade selected={selected} /> : null}
    </View>
  );
}

function SelectionExcerptFade({ selected }: { selected: boolean }) {
  const [background, selection] = useThemeColor(['chat-background', 'secondary']);
  const { backgroundColor: clearBackground } = useResolveClassNames('bg-chat-background/0');
  const { backgroundColor: clearSelection } = useResolveClassNames('bg-secondary/0');
  return (
    <View pointerEvents="none" className="absolute right-0 bottom-0 left-0 h-14">
      <EdgeScrim
        colors={[clearBackground ?? 'transparent', background]}
        pointerEvents="auto"
        style={StyleSheet.absoluteFill}
      />
      {selected ? (
        <EdgeScrim
          colors={[clearSelection ?? 'transparent', selection]}
          pointerEvents="auto"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </View>
  );
}
