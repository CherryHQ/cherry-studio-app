import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import {
  Button,
  Citation,
  DocumentReader,
  InlineMention,
  MarkdownText,
  MessagePart,
  SessionHistory,
  TaskCard,
  TranscriptMarker,
  Typography,
} from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { View } from 'react-native';
import { fn } from 'storybook/test';

import { MessagePartStoryFrame } from './story-frame';

const onLinkPress = fn();
const onSourcePress = fn();
const onCopy = fn();

const meta = {
  title: 'Message Parts/Content',
  component: MessagePart,
  args: { children: null },
  parameters: { controls: { disable: true } },
} satisfies Meta<typeof MessagePart>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Gallery: Story = {
  render: () => (
    <MessagePartStoryFrame>
      {() => (
        <MessagePart>
          <MarkdownText
            fontSizeStep={0}
            isStreaming={false}
            markdown={
              '## Text\n\nMarkdown with **emphasis**, `code`, and [a link](https://cherry-ai.com).'
            }
            onLinkPress={onLinkPress}
          />
          <MessagePart.Translation>
            <MarkdownText
              fontSizeStep={0}
              isStreaming={false}
              markdown="Translated response with the same message typography."
              onLinkPress={onLinkPress}
            />
          </MessagePart.Translation>
          <MessagePart.Error
            message="The provider returned an invalid response."
            title="Request failed"
          />
          <MessagePart.Source
            label="Cherry Studio documentation"
            onPress={onSourcePress}
            url="https://docs.cherry-ai.com/getting-started"
          />
        </MessagePart>
      )}
    </MessagePartStoryFrame>
  ),
};

export const DetailSections: Story = {
  render: () => (
    <MessagePartStoryFrame>
      {() => (
        <View className="gap-6">
          <MessagePart.TextSection
            title="Result"
            value="Found three matching documents. The latest revision includes the requested configuration."
          />
          <MessagePart.Section
            title="Arguments"
            action={
              <Button
                accessibilityLabel="Copy full text"
                icon={<CopyIcon />}
                onPress={onCopy}
                size="sm"
                variant="ghost"
              />
            }
          >
            <MarkdownText
              fontSizeStep={0}
              markdown={
                '```json\n{\n  "question": "Transcribe the recording",\n  "refs": ["audio-1"],\n  "includeTimestamps": false\n}\n```'
              }
              onLinkPress={onLinkPress}
            />
          </MessagePart.Section>
          <MessagePart.TextSection
            title="Error"
            tone="danger"
            value="The provider could not complete the request. Try again after the rate limit resets."
          />
          <MessagePart.ValueSection
            title="Details"
            value={{ Status: 429, Provider: 'Example provider', 'Retry after': '30 s' }}
          />
          <MessagePart.TextSection
            title="Response body"
            value={'{\n  "error": {\n    "code": "rate_limit",\n    "retryAfter": 30\n  }\n}'}
            variant="code"
          />
        </View>
      )}
    </MessagePartStoryFrame>
  ),
};

export const SourceAndMentions: Story = {
  render: () => (
    <MessagePartStoryFrame>
      {() => (
        <MessagePart>
          <Typography.Body>
            Read <InlineMention>Notes</InlineMention> before opening this result.
          </Typography.Body>
          <Citation.Summary
            icons={['A', 'B', 'C', 'D'].map((name) => (
              <Citation.Icon key={name} siteName={name} faviconUrls={[]} />
            ))}
            label="4 sources"
            onPress={onSourcePress}
          />
          <Citation
            accessibilityLabel="1. Open Notes"
            siteName="Notes"
            title="Source details"
            content="A short excerpt"
            icon={<Citation.Icon siteName="Notes" faviconUrls={[]} />}
            onPress={onSourcePress}
          />
        </MessagePart>
      )}
    </MessagePartStoryFrame>
  ),
};

export const Tasks: Story = {
  render: () => (
    <MessagePartStoryFrame>
      {() => (
        <MessagePart>
          <TranscriptMarker busy={false} inline={false} label="Context updated" showLabel={false} />
          <TaskCard
            title="Review"
            state="attention"
            notice="Approve a workspace"
            actionLabel="Review"
            summary="Check layout changes and run verification."
            attachments="1 attachment"
            status="Waiting"
            metadata="Desktop · Builder · cherry-studio-app"
            action={{ onPress: onSourcePress, accessibilityLabel: 'Review workspace' }}
          />
          <TaskCard title="Review" state="completed" status="Complete" metadata="Desktop" />
          <TaskCard.Strip accessibilityLabel="Desktop tasks">
            <TaskCard.Pill
              title="Deploy"
              status="Waiting"
              state="attention"
              accessibilityLabel="Review deploy"
              onPress={onSourcePress}
            />
            <TaskCard.Pill
              title="Audit"
              status="Running"
              state="running"
              accessibilityLabel="Open audit"
              onPress={onSourcePress}
            />
          </TaskCard.Strip>
          <TaskCard.Operation>read_notes</TaskCard.Operation>
          <TaskCard.Progress title="Read notes" status="Unavailable" failed />
        </MessagePart>
      )}
    </MessagePartStoryFrame>
  ),
};

export const InlineFile: Story = {
  render: () => (
    <MessagePartStoryFrame>
      {() => (
        <MessagePart>
          <DocumentReader.Preview name="notes.txt" isCode={false} isStreaming text="A new note" />
          <DocumentReader.Preview
            name="config.ts"
            isCode
            isStreaming={false}
            text={'const value = 2;\n'.repeat(82)}
          />
        </MessagePart>
      )}
    </MessagePartStoryFrame>
  ),
};

export const ScheduledSessions: Story = {
  render: () => (
    <SessionHistory>
      <SessionHistory.Group
        title="Daily summary"
        subtitle="Weekdays"
        expanded
        onToggle={onSourcePress}
      >
        <SessionHistory.Item title="Monday" selected timestamp="08:00" onPress={onSourcePress} />
        <SessionHistory.Item
          title="Sunday"
          selected={false}
          timestamp="08:00"
          onPress={onSourcePress}
        />
      </SessionHistory.Group>
    </SessionHistory>
  ),
};
