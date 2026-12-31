import CodeXmlIcon from '@cherrystudio/app-icons/icons/code-xml';
import FileTextIcon from '@cherrystudio/app-icons/icons/file-text';
import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { ContentStack } from '@ui/layout/content-stack';
import { layoutSpacing } from '@ui/layout/spacing';
import { splitTextBlocks } from '@ui/utils/text-blocks';
import { type PropsWithChildren, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

/** One preview container: file identity above either raw Markdown or rendered HTML. */
export function Source({
  children,
  filename,
  detail,
  source,
  format,
  bottomInset,
}: PropsWithChildren<{
  filename: string;
  detail: string;
  source: string;
  format: 'html' | 'markdown';
  bottomInset: number;
}>) {
  const Icon = format === 'html' ? CodeXmlIcon : FileTextIcon;
  return (
    <ContentStack size="viewport">
      <View className="flex-row items-center gap-2.5 border-border-subtle border-b px-4 py-3.5">
        <View className="size-9 items-center justify-center rounded-xl bg-secondary">
          <Glyph icon={Icon} size="control" />
        </View>
        <ContentStack size="remaining">
          <Typography.Compact emphasis="strong" numberOfLines={1}>
            {filename}
          </Typography.Compact>
          <Typography.Caption>{detail}</Typography.Caption>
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
