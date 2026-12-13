import CodeXmlIcon from '@cherrystudio/app-icons/icons/code-xml';
import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import { Typography } from '@cherrystudio/ui/components';
import { layoutSpacing, ContentStack } from '@cherrystudio/ui/layout';
import { splitTextBlocks } from '@cherrystudio/ui/utils';
import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { type PropsWithChildren, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

/** One preview container: file identity above either raw Markdown or rendered HTML. */
export function DocumentFilePreview({
  children,
  filename,
  messageCount,
  source,
  format,
  bottomInset,
}: PropsWithChildren<{
  filename: string;
  messageCount?: number;
  source: string;
  format: 'html' | 'markdown';
  bottomInset: number;
}>) {
  const { t, i18n } = useTranslation();
  const bytes = useMemo(() => new TextEncoder().encode(source).byteLength, [source]);
  const unit = bytes >= 1_000_000 ? 'MB' : bytes >= 1000 ? 'KB' : 'B';
  const amount = bytes / (unit === 'MB' ? 1_000_000 : unit === 'KB' ? 1000 : 1);
  const size = `${new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 1 }).format(amount)} ${unit}`;
  const Icon = format === 'html' ? CodeXmlIcon : FileTextIcon;
  return (
    <ContentStack size="viewport">
      <View className="flex-row items-center gap-2.5 border-border-subtle border-b px-4 py-3.5">
        <View className="size-9 items-center justify-center rounded-xl bg-secondary">
          <Icon className="size-5 text-foreground" />
        </View>
        <ContentStack size="remaining">
          <Typography.Compact emphasis="strong" numberOfLines={1}>
            {filename}
          </Typography.Compact>
          <Typography.Caption>
            {messageCount === undefined
              ? size
              : `${t('sharing.messageCount', { count: messageCount })} · ${size}`}
          </Typography.Caption>
        </ContentStack>
      </View>
      {format === 'markdown' ? (
        <MarkdownSourcePreview source={source} bottomInset={bottomInset} />
      ) : (
        children
      )}
    </ContentStack>
  );
}

function MarkdownSourcePreview({ source, bottomInset }: { source: string; bottomInset: number }) {
  const blocks = useMemo(() => splitTextBlocks(source), [source]);
  return (
    <LegendList
      data={blocks}
      keyExtractor={sourceBlockKey}
      estimatedItemSize={400}
      nestedScrollEnabled
      recycleItems={false}
      renderItem={renderSourceBlock}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: layoutSpacing.sheetGutter + bottomInset },
      ]}
      style={styles.list}
    />
  );
}

// The immutable file stays in source order; blocks are never reordered or recycled.
function sourceBlockKey(_block: string, index: number) {
  return String(index);
}
function renderSourceBlock({ item }: LegendListRenderItemProps<string>) {
  return (
    <Text selectable className="font-mono text-foreground" style={styles.source}>
      {item}
    </Text>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  content: { padding: layoutSpacing.sheetGutter },
  source: { fontSize: 12.5, lineHeight: 20 },
});
