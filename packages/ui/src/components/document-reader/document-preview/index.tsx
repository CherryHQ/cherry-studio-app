import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ContentStack } from '../../../layout/content-stack';
import { useMessageListDisclosureToggle } from '../../../layout/message-list-disclosure';
import { layoutSpacing } from '../../../layout/spacing';
import { Typography } from '../../typography';
import { type TextChunk, splitPreviewChunks } from '../split-preview-chunks';

const PREVIEW_LINE_COUNT = 4;
const PREVIEW_LINE_CHARACTERS = 160;

export function DocumentPreview(content: {
  name?: string;
  text: string;
  isStreaming: boolean;
  isCode: boolean;
  testID?: string;
  streamingTestID?: string;
  completedTestID?: string;
}) {
  const lines = content.isStreaming
    ? content.text.trimEnd().split(/\r?\n/).slice(-PREVIEW_LINE_COUNT)
    : [];

  return (
    <ContentStack gap="compact" testID={content.testID}>
      {content.name ? (
        <Typography.Caption
          format="code"
          ellipsizeMode="middle"
          numberOfLines={1}
          selectable={false}
        >
          {content.name}
        </Typography.Caption>
      ) : null}
      {content.isStreaming ? (
        <View
          accessibilityElementsHidden
          className="rounded-lg bg-code-block px-3 py-2"
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          testID={content.streamingTestID}
        >
          {Array.from({ length: PREVIEW_LINE_COUNT }, (_, index) => {
            const line = lines[index - (PREVIEW_LINE_COUNT - lines.length)] ?? '';
            // Keep the newest characters, including for minified source. Never begin on half
            // a surrogate pair. Stable line slots reserve space without fixed font dimensions.
            const text = line.slice(-PREVIEW_LINE_CHARACTERS).replace(/^[\uDC00-\uDFFF]/, '');
            return (
              <Text
                className={`text-foreground-tertiary text-xs ${content.isCode ? 'font-mono' : ''}`}
                ellipsizeMode="head"
                key={index}
                numberOfLines={1}
                selectable={false}
              >
                {text || '\u00A0'}
              </Text>
            );
          })}
        </View>
      ) : (
        <CompletedContent
          isCode={content.isCode}
          text={content.text}
          testID={content.completedTestID}
        />
      )}
    </ContentStack>
  );
}

function CompletedContent({
  isCode,
  text,
  testID,
}: {
  isCode: boolean;
  text: string;
  testID?: string;
}) {
  const chunks = useMemo(() => splitPreviewChunks(text), [text]);
  // Reading inline source detaches live-edge following just like expanding a process step.
  const stopFollowing = useMessageListDisclosureToggle();

  if (chunks.length <= 1) {
    return (
      <ScrollView
        alwaysBounceVertical={false}
        className="max-h-48 rounded-lg bg-code-block"
        contentContainerClassName="px-3 py-2"
        nestedScrollEnabled
        onScrollBeginDrag={stopFollowing}
        testID={testID}
      >
        <PreviewText isCode={isCode} text={text} />
      </ScrollView>
    );
  }

  return (
    <View className="h-48 overflow-hidden rounded-lg bg-code-block">
      <LegendList
        alwaysBounceVertical={false}
        contentContainerStyle={styles.content}
        data={chunks}
        extraData={isCode}
        keyExtractor={getContentChunkKey}
        nestedScrollEnabled
        onScrollBeginDrag={stopFollowing}
        recycleItems
        renderItem={renderContentChunk}
        style={styles.list}
        testID={testID}
      />
    </View>
  );
}

function getContentChunkKey(chunk: TextChunk) {
  return String(chunk.offset);
}

function renderContentChunk({ item, extraData }: LegendListRenderItemProps<TextChunk>) {
  // The next text node supplies the line break between chunks; keep intentional blank lines.
  return <PreviewText isCode={Boolean(extraData)} text={item.text.replace(/\r?\n$/, '')} />;
}

function PreviewText({ isCode, text }: { isCode: boolean; text: string }) {
  return (
    <Text
      className={`text-muted-foreground text-xs ${isCode ? 'font-mono' : ''}`}
      selectable={false}
    >
      {text || '\u00A0'}
    </Text>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: layoutSpacing.itemGap, paddingVertical: layoutSpacing.compactGap },
  list: { flex: 1 },
});
