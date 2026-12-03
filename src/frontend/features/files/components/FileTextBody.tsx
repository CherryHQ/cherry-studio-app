import { splitTextBlocks, type TextBlockLimits } from '@cherrystudio/ui/utils';
import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import { useLayoutWidth } from '@/frontend/hooks/useLayoutWidth';

const pagePadding = 16;
// A native text view lays out and draws its whole block, so a large file is read through bounded
// blocks that mount only near the viewport. Source rows continue past 240 characters so a block
// stays a few screens wide.
const sourceLimits: TextBlockLimits = {
  maxBlockLength: 2000,
  maxBlockLines: 20,
  maxLineLength: 240,
};
const estimatedBlockHeight = 480;
const MARKDOWN_BLOCK_TARGET = 3000;
const CODE_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const ATX_HEADING = /^#{1,6}(?:[ \t]|$)/;
const LIST_ITEM = /^(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;
const LINK_DEFINITION = /^ {0,3}\[[^\]]+\]:/;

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
  const blocks = useMemo(() => splitMarkdownBlocks(text), [text]);
  const contentContainerStyle = usePageContentStyle(pagePadding, bottomInset);

  return (
    <LegendList
      contentContainerStyle={contentContainerStyle}
      data={blocks}
      estimatedItemSize={estimatedBlockHeight}
      extraData={blocks.length}
      keyExtractor={blockKeyExtractor}
      recycleItems
      renderItem={renderMarkdownBlock}
      style={[styles.list, styles.readableColumn]}
    />
  );
}

export function splitMarkdownBlocks(text: string): string[] {
  if (text.length <= MARKDOWN_BLOCK_TARGET) return [text];

  const blocks: string[] = [];
  let start = 0;
  let lastBoundary = 0;
  let offset = 0;
  let afterBlank = false;
  let hasContent = false;
  let fence = '';
  let mathCloser = '';

  function splitAt(boundary: number) {
    if (boundary - start > MARKDOWN_BLOCK_TARGET && lastBoundary > start) {
      blocks.push(text.slice(start, lastBoundary));
      start = lastBoundary;
    }
    if (boundary - start >= MARKDOWN_BLOCK_TARGET) {
      blocks.push(text.slice(start, boundary));
      start = boundary;
    }
    lastBoundary = boundary;
  }

  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const lineStart = offset;
    offset += rawLine.length + 1;
    const fenceMatch = CODE_FENCE.exec(line);
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence[0] &&
        fenceMatch[1].length >= fence.length &&
        !fenceMatch[2].trim()
      ) {
        fence = '';
      }
      continue;
    }
    if (mathCloser) {
      if (line.trimEnd().endsWith(mathCloser)) mathCloser = '';
      continue;
    }
    if (/^[ \t]*$/.test(line)) {
      afterBlank = true;
      continue;
    }
    // Reference links may resolve against definitions in any section of the document.
    if (LINK_DEFINITION.test(line)) return [text];
    // Keep indented continuations, list items and contiguous table rows together.
    if (
      hasContent &&
      (ATX_HEADING.test(line) || (afterBlank && !/^[ \t]/.test(line) && !LIST_ITEM.test(line)))
    ) {
      splitAt(lineStart);
    }
    hasContent = true;
    afterBlank = false;
    if (fenceMatch && (fenceMatch[1][0] !== '`' || !fenceMatch[2].includes('`'))) {
      fence = fenceMatch[1];
    } else if (/^ {0,3}\$\$/.test(line) && !line.trimStart().slice(2).includes('$$')) {
      mathCloser = '$$';
    } else if (/^ {0,3}\\\[[ \t]*$/.test(line)) {
      mathCloser = '\\]';
    }
  }

  splitAt(text.length);
  if (start < text.length) blocks.push(text.slice(start));
  return blocks;
}

function PlainTextBody({ bottomInset, text }: TextBodyProps) {
  const blocks = useMemo(() => splitTextBlocks(text), [text]);
  const contentContainerStyle = usePageContentStyle(pagePadding, bottomInset);

  return (
    <LegendList
      contentContainerStyle={contentContainerStyle}
      data={blocks}
      estimatedItemSize={estimatedBlockHeight}
      keyExtractor={blockKeyExtractor}
      recycleItems
      renderItem={renderPlainTextBlock}
      style={[styles.list, styles.plainTextColumn]}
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
    <ScrollView horizontal onLayout={onLayout} style={styles.list}>
      <View style={{ minWidth: width, paddingHorizontal: pagePadding }}>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.ruler}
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
      paddingBottom: bottomInset + pagePadding,
      paddingHorizontal,
      paddingTop: pagePadding,
    }),
    [bottomInset, paddingHorizontal],
  );
}

function blockKeyExtractor(_block: string, index: number) {
  return String(index);
}

function renderMarkdownBlock({ data, index, item }: LegendListRenderItemProps<string>) {
  return (
    <MarkdownText
      allowTrailingMargin={index < data.length - 1}
      markdown={item}
      selectable={false}
    />
  );
}

function renderPlainTextBlock({ item }: LegendListRenderItemProps<string>) {
  return (
    <Text className="text-base text-foreground" selectable={false}>
      {item}
    </Text>
  );
}

function renderSourceBlock({ item }: LegendListRenderItemProps<string>) {
  return (
    <Text className="font-mono text-base text-foreground" selectable={false}>
      {item}
    </Text>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  plainTextColumn: { alignSelf: 'center', maxWidth: 720, width: '100%' },
  readableColumn: { alignSelf: 'center', maxWidth: 720 + 2 * pagePadding, width: '100%' },
  ruler: { height: 0, opacity: 0, overflow: 'hidden' },
});
