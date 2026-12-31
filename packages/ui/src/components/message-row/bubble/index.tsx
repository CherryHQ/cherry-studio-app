import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { BackgroundPressExclusion } from '@ui/components/background-press';
import { Typography } from '@ui/components/typography';
import { Inline, ContentStack } from '@ui/layout/content-stack';
import type { PropsWithChildren, ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

const USER_MESSAGE_BUBBLE_HORIZONTAL_PADDING = 16;
const USER_MESSAGE_BUBBLE_VERTICAL_PADDING = 10;

type MessageBubbleProps = PropsWithChildren<{
  attachments?: ReactNode;
  notices?: readonly { key: string; text: string; tone: 'neutral' | 'warning' }[];
  quote?: ReactNode;
  variant?: 'default' | 'selection';
  editingContext?: 'question' | 'continuation';
  outlineTestID?: string;
}>;

/** Group source-owned or local attachments above the user text and the quote below it. */
function Bubble({
  attachments,
  notices,
  variant = 'default',
  editingContext,
  quote,
  children,
  outlineTestID,
}: MessageBubbleProps) {
  return (
    <ContentStack align="end" size="fullWidth">
      <View
        className={variant === 'selection' ? 'w-[86%] items-end gap-2' : 'w-[88%] items-end gap-2'}
      >
        {attachments ? (
          <ContentStack align="end" gap="tight" size="fullWidth">
            <BackgroundPressExclusion className="w-full flex-row flex-wrap justify-end gap-2 self-end">
              {attachments}
            </BackgroundPressExclusion>
            {notices && notices.length > 0 ? (
              <ContentStack align="end" gap="tight" size="fullWidth">
                {notices.map((notice) =>
                  notice.tone === 'neutral' ? (
                    <Typography.Caption align="right" key={notice.key}>
                      {notice.text}
                    </Typography.Caption>
                  ) : (
                    <Inline align="start" gap="snug" key={notice.key}>
                      <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
                      <Typography.Caption fit="compress">{notice.text}</Typography.Caption>
                    </Inline>
                  ),
                )}
              </ContentStack>
            ) : null}
          </ContentStack>
        ) : null}
        {children != null ? (
          <View
            className={
              editingContext === 'continuation'
                ? 'self-end rounded-3xl bg-transparent'
                : 'self-end rounded-3xl bg-chat-user'
            }
            collapsable={false}
            style={styles.bubble}
          >
            {editingContext === 'question' ? (
              <View
                pointerEvents="none"
                className="absolute inset-0 rounded-3xl border-[1.5px] border-border-selected"
                testID={outlineTestID}
              />
            ) : null}
            {children}
          </View>
        ) : null}
        {quote}
      </View>
    </ContentStack>
  );
}

const styles = StyleSheet.create({
  bubble: {
    paddingHorizontal: USER_MESSAGE_BUBBLE_HORIZONTAL_PADDING,
    paddingVertical: USER_MESSAGE_BUBBLE_VERTICAL_PADDING,
  },
});

/** The continuation line marks a group without dimming text, attachments or controls. */
function Group({
  children,
  continuation,
  edgeTestID,
}: PropsWithChildren<{ continuation: boolean; edgeTestID?: string }>) {
  return (
    <View>
      {continuation ? (
        <View
          pointerEvents="none"
          className="absolute -left-2 top-0 bottom-0 border-l border-border-subtle"
          testID={edgeTestID}
        />
      ) : null}
      {children}
    </View>
  );
}
export const MessageBubble = Object.assign(Bubble, { Group });
