import { Button } from '@cherrystudio/ui/components';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View, type ViewInstance } from 'react-native';

import { useComposerMeta, useComposerState } from '@/frontend/components/Composer';
import { PluginIcon } from '@/frontend/components/PluginIcon';

import type { ChatInputPlugin } from '../utils/chatInputPlugins';
import { createMentionLabel } from '../utils/mentionLabels';
import { createPluginMentionUrl, readPluginMentions } from '../utils/pluginMentions';
import { ComposerPickerSheet, PickerOptionRow } from './ComposerPickerSheet';

type ChatInputPluginSheetProps = {
  onConnect: () => void;
  onClose: () => void;
  onClosed?: () => void;
  onSelect: () => boolean;
  open: boolean;
  plugins: readonly ChatInputPlugin[];
  returnFocusRef?: RefObject<ViewInstance | null>;
};

/** Reads composer context here; the portal receives presentation and callbacks only. */
export function ChatInputPluginSheet({
  onClose,
  onClosed,
  onConnect,
  onSelect,
  open,
  plugins,
  returnFocusRef,
}: ChatInputPluginSheetProps) {
  const { t } = useTranslation();
  const { inputRef } = useComposerMeta();
  const { draft } = useComposerState();
  const selectedIds = new Set(readPluginMentions(draft).pluginServerIds);

  function select(plugin: ChatInputPlugin) {
    if (!open || !onSelect()) return;
    if (!selectedIds.has(plugin.serverId)) {
      inputRef.current?.insertLink(
        createMentionLabel(t(`plugins.catalog.${plugin.id}.name`)),
        createPluginMentionUrl(plugin.serverId, plugin.id),
      );
      inputRef.current?.insertText(' ');
    }
  }

  return (
    <ComposerPickerSheet
      footer={
        <Button onPress={onConnect} testID="chat-plugin-add">
          {t('plugins.composer.add')}
        </Button>
      }
      onClosed={onClosed}
      onClose={onClose}
      open={open}
      returnFocusRef={returnFocusRef}
      testID="chat-plugin-sheet"
      title={t('plugins.title')}
    >
      {plugins.length === 0 ? (
        <View className="gap-2 px-3 py-2">
          <Text className="text-sm text-muted-foreground">{t('plugins.composer.empty')}</Text>
        </View>
      ) : (
        plugins.map((plugin, index) => (
          <PickerOptionRow
            key={plugin.id}
            index={index}
            accessibilityLabel={t(`plugins.catalog.${plugin.id}.name`)}
            accessibilityState={{ selected: selectedIds.has(plugin.serverId) }}
            icon={<PluginIcon icon={plugin.icon} size="small" />}
            onPress={() => select(plugin)}
            testID={`chat-plugin-${plugin.id}`}
          />
        ))
      )}
    </ComposerPickerSheet>
  );
}
