import { Typography } from '@cherrystudio/ui/components';
import { CONTENT_WIDTH_CLASSES, layoutSpacing } from '@cherrystudio/ui/layout';
import { splitTextBlocks, type TextBlockLimits } from '@cherrystudio/ui/utils';
import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import { useLayoutWidth } from '@/frontend/hooks/useLayoutWidth';

const READABLE_COLUMN = `${CONTENT_WIDTH_CLASSES.reading} self-center`;
// A native text view lays out and draws its whole block, so a large file is read through bounded
// blocks that mount only near the viewport. Source rows continue past 240 characters so a block
// stays a few screens wide.
const sourceLimits: TextBlockLimits = {
  maxBlockLength: 2000,
  maxBlockLines: 20,
  maxLineLength: 240,
};
const estimatedBlockHeight = 480;

type TextBodyProps = { bottomInset: number; text: string };

export function FileTextBody({
  bottomInset,
  text,
  variant,
}: {
  /** Space kept clear below the text; defaults to the bottom safe area. */
  bottomInset?: number;
  text: string;
  variant: 'markdown' | 'source' | 'text';
}) {
  const { bottom } = useSafeAreaInsets();
  const props = { bottomInset: bottomInset ?? bottom, text };

  if (variant === 'markdown') return <MarkdownBody {...props} />;
  return variant === 'text' ? <PlainTextBody {...props} /> : <SourceTextBody {...props} />;
}

function MarkdownBody({ bottomInset, text }: TextBodyProps) {
  const contentContainerStyle = usePageContentStyle(layoutSpacing.pageGutter, bottomInset);

  return (
    <ScrollView className="flex-1" contentContainerStyle={contentContainerStyle}>
      <View className={READABLE_COLUMN}>
        <MarkdownText markdown={text} selectable={false} />
      </View>
    </ScrollView>
  );
}

function PlainTextBody({ bottomInset, text }: TextBodyProps) {
  const readableColumn = useResolveClassNames(READABLE_COLUMN);
  const blocks = useMemo(() => splitTextBlocks(text), [text]);
  const contentContainerStyle = usePageContentStyle(layoutSpacing.pageGutter, bottomInset);

  return (
    <LegendList
      contentContainerStyle={contentContainerStyle}
      data={blocks}
      estimatedItemSize={estimatedBlockHeight}
      keyExtractor={blockKeyExtractor}
      recycleItems
      renderItem={renderPlainTextBlock}
      style={[styles.list, readableColumn]}
    />
  );
}

/**
 * Long source lines scroll sideways instead of wrapping. The list is as wide as its longest row,
 * which an invisible copy of that row measures; the horizontal scroll view stretches it to the
 * page height.
 */
function SourceTextBody({ bottomInset, text }: TextBodyProps) {
  const blocks = useMemo(() => splitTextBlocks(text, sourceLimits), [text]);
  const longestRow = useMemo(() => {
    let longest = '';
    for (const row of text.split('\n')) {
      if (row.length > longest.length) longest = row.slice(0, sourceLimits.maxLineLength);
    }
    return longest;
  }, [text]);
  const { onLayout, width } = useLayoutWidth();
  const contentContainerStyle = usePageContentStyle(0, bottomInset);

  return (
    <ScrollView horizontal onLayout={onLayout} className="flex-1">
      <View style={{ minWidth: width, paddingHorizontal: layoutSpacing.pageGutter }}>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="h-0 overflow-hidden opacity-0"
        >
          <Text className="font-mono text-base" numberOfLines={1}>
            {longestRow}
          </Text>
        </View>
        <LegendList
          contentContainerStyle={contentContainerStyle}
          data={blocks}
          estimatedItemSize={estimatedBlockHeight}
          keyExtractor={blockKeyExtractor}
          recycleItems
          renderItem={renderSourceBlock}
          style={styles.list}
        />
      </View>
    </ScrollView>
  );
}

function usePageContentStyle(paddingHorizontal: number, bottomInset: number) {
  return useMemo(
    () => ({
      paddingBottom: bottomInset + layoutSpacing.pageGutter,
      paddingHorizontal,
      paddingTop: layoutSpacing.pageGutter,
    }),
    [bottomInset, paddingHorizontal],
  );
}

function blockKeyExtractor(_block: string, index: number) {
  return String(index);
}

function renderPlainTextBlock({ item }: LegendListRenderItemProps<string>) {
  return <Typography.Body selectable={false}>{item}</Typography.Body>;
}

function renderSourceBlock({ item }: LegendListRenderItemProps<string>) {
  return (
    <Typography.Body format="code" selectable={false}>
      {item}
    </Typography.Body>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
});
