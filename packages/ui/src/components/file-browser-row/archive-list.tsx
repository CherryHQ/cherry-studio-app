import FileIcon from '@cherrystudio/app-icons/icons/file';
import FolderIcon from '@cherrystudio/app-icons/icons/folder';
import { LegendList, type LegendListProps } from '@legendapp/list/react-native';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack } from '../../layout/content-stack';
import { layoutSpacing } from '../../layout/spacing';
import { Image } from '../image';
import { ActionMenu } from '../menu';
import { Typography } from '../typography';
import { Glyph, type GlyphProps } from '../typography/glyph';
import type { FileListProps } from './file-lists';

type ArchiveListProps<T> = FileListProps<T> &
  Pick<LegendListProps<T>, 'refreshing' | 'onRefresh'> & {
    applyHorizontalInsets?: boolean;
    filters?: ReactNode;
    notice: string;
    summary?: string;
  };

function List<T>({
  applyHorizontalInsets = true,
  filters,
  notice,
  summary,
  ...props
}: ArchiveListProps<T>) {
  const { bottom, left, right } = useSafeAreaInsets();
  return (
    <View
      className="flex-1"
      style={applyHorizontalInsets ? { paddingLeft: left, paddingRight: right } : undefined}
    >
      <LegendList
        {...props}
        style={{ flex: 1 }}
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: layoutSpacing.pageGutter,
          paddingBottom: bottom + layoutSpacing.listBottomPadding,
        }}
        contentInsetAdjustmentBehavior="automatic"
        recycleItems
        onEndReachedThreshold={0.5}
        ListHeaderComponent={
          <View className="gap-3 pt-2 pb-4">
            <View className="gap-1 rounded-xl border-continuous border border-border px-4 py-3">
              <Typography.Body tone="muted">{notice}</Typography.Body>
              {summary ? <Typography.Description>{summary}</Typography.Description> : null}
            </View>
            {filters}
          </View>
        }
      />
    </View>
  );
}

type ArchiveAction = {
  id: string;
  label: string;
  accessibilityLabel: string;
  destructive?: boolean;
  onPress: () => void;
};

function Item({
  actions,
  description,
  disabled,
  preview,
  testID,
  title,
}: {
  actions: readonly ArchiveAction[];
  description: string;
  disabled: boolean;
  preview: ReactNode;
  testID?: string;
  title: string;
}) {
  return (
    <View className="py-3">
      <ActionMenu
        items={actions.map(({ id, label, destructive, onPress }) => ({
          id,
          label,
          destructive,
          onPress,
          disabled,
        }))}
      >
        <Pressable
          accessibilityActions={
            disabled
              ? []
              : actions.map((action) => ({ name: action.id, label: action.accessibilityLabel }))
          }
          accessibilityHint={description}
          accessibilityLabel={title}
          accessibilityRole="button"
          className="min-h-12 flex-row items-center gap-4 active:opacity-60"
          disabled={disabled}
          onAccessibilityAction={({ nativeEvent }) => {
            if (!disabled)
              actions.find((action) => action.id === nativeEvent.actionName)?.onPress();
          }}
          testID={testID}
        >
          {preview}
          <ContentStack gap="detail" size="remaining">
            <Typography.Body numberOfLines={2}>{title}</Typography.Body>
            <Typography.Description>{description}</Typography.Description>
          </ContentStack>
        </Pressable>
      </ActionMenu>
    </View>
  );
}

function Preview({ children }: { children: ReactNode }) {
  return (
    <View
      accessibilityElementsHidden
      className="size-12 shrink-0 items-center justify-center"
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      {children}
    </View>
  );
}

function Thumbnail({
  folder = false,
  icon,
  uri,
  recyclingKey,
}: {
  folder?: boolean;
  icon?: GlyphProps['icon'];
  uri?: string;
  recyclingKey?: string;
}) {
  return (
    <View
      accessibilityElementsHidden
      className="size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border-continuous bg-secondary"
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      <Glyph icon={icon ?? (folder ? FolderIcon : FileIcon)} size="action" />
      {uri ? (
        <Image
          accessible={false}
          className="absolute inset-0 size-full"
          contentFit="cover"
          recyclingKey={recyclingKey}
          source={uri}
        />
      ) : null}
    </View>
  );
}

export const ArchiveList = Object.assign(List, { Item, Preview, Thumbnail });
