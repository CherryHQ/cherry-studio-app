import { formatMessagePartValue, MessagePart, TaskCard } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import { useInlineImagePreview } from '@/frontend/appShell/filePreview';
import { MarkdownText } from '@/frontend/components/MarkdownText';
import { MessageDetailSection, MessageDetailText } from '@/frontend/components/MessageDetail';
import { useI18n } from '@/frontend/i18n';

import { SourceLink } from '../../SourceLink';
import {
  formatToolResultJson,
  getToolResultCopyText,
  type ToolResultContent,
} from '../toolResultContent';

const TOOL_RESULT_PREVIEW_LENGTH = 24_000;

type ToolResultContentRendererProps = {
  title: string;
  tone?: 'danger';
  contents: readonly ToolResultContent[];
  imageAccessibilityLabel: string;
  renderResourceLink?: (
    content: Extract<ToolResultContent, { kind: 'resource-link' }>,
  ) => ReactNode;
};

export function ToolResultContentRenderer({
  title,
  tone,
  contents,
  imageAccessibilityLabel,
  renderResourceLink,
}: ToolResultContentRendererProps) {
  const single = contents.length === 1 ? contents[0] : undefined;
  if (single?.kind === 'code' || single?.kind === 'json') {
    return (
      <MessageDetailText
        copyTestID="tool-result-copy-full-text"
        language={single.kind === 'json' ? 'json' : single.language}
        title={title}
        tone={tone}
        copyText={single.kind === 'json' ? () => formatToolResultJson(single.value) : undefined}
        value={
          single.kind === 'json'
            ? formatMessagePartValue(single.value, TOOL_RESULT_PREVIEW_LENGTH, 'json')
            : single.content
        }
        variant="code"
      />
    );
  }

  return (
    <MessageDetailSection
      title={title}
      tone={tone}
      copyText={
        contents.some((content) => content.kind !== 'image')
          ? () => getToolResultCopyText(contents)
          : undefined
      }
      copyTestID="tool-result-copy-full-text"
    >
      <ContentStack gap="group">
        {contents.map((content, index) => (
          <ToolResultContentItem
            content={content}
            imageAccessibilityLabel={imageAccessibilityLabel}
            renderResourceLink={renderResourceLink}
            key={createContentKey(content, index)}
          />
        ))}
      </ContentStack>
    </MessageDetailSection>
  );
}

function ToolResultContentItem({
  content,
  imageAccessibilityLabel,
  renderResourceLink,
}: {
  content: ToolResultContent;
  imageAccessibilityLabel: string;
  renderResourceLink?: ToolResultContentRendererProps['renderResourceLink'];
}) {
  switch (content.kind) {
    case 'audio':
    case 'resource':
      return <MessagePart.TextBody value={content.fallbackText} />;
    case 'code':
      return <CodeContent content={content.content} language={content.language} />;
    case 'image':
      return (
        <ToolImagePreview
          accessibilityLabel={imageAccessibilityLabel}
          source={`data:${content.mimeType};base64,${content.data}`}
        />
      );
    case 'json':
      return (
        <CodeContent
          content={formatMessagePartValue(content.value, TOOL_RESULT_PREVIEW_LENGTH, 'json')}
          copyText={() => formatToolResultJson(content.value)}
          language="json"
        />
      );
    case 'markdown':
      return (
        <MarkdownText
          markdown={formatMessagePartValue(content.content, TOOL_RESULT_PREVIEW_LENGTH - 64)}
        />
      );
    case 'resource-link':
      if (renderResourceLink) return renderResourceLink(content);
      return isExternalResourceUri(content.uri) ? (
        <SourceLink label={content.label} url={content.uri} variant="listItem" />
      ) : (
        <MessagePart.TextBody value={content.label} />
      );
    case 'text':
      return <MessagePart.TextBody value={content.content} />;
  }
}

function ToolImagePreview({
  accessibilityLabel,
  source,
}: {
  accessibilityLabel: string;
  source: string;
}) {
  const previewImage = useInlineImagePreview();
  return (
    <TaskCard.Preview
      accessibilityLabel={accessibilityLabel}
      onPress={previewImage}
      source={source}
    />
  );
}

function CodeContent({
  content,
  copyText,
  language,
}: {
  content: string;
  copyText?: () => string;
  language?: string;
}) {
  const { t } = useI18n();
  return (
    <MessageDetailText
      copyText={copyText}
      language={language}
      title={t('chat.tool.code')}
      value={content}
      variant="code"
    />
  );
}

function isExternalResourceUri(uri: string) {
  return /^https?:\/\//i.test(uri.trim());
}

function createContentKey(content: ToolResultContent, index: number) {
  // Output blocks have no persisted ID. JSON keeps its slot when its value updates.
  if (content.kind === 'json') return `tool-result-json-${index}`;
  const value = contentKeyValue(content);
  let hash = 0;
  const sample = `${value.length}:${value.slice(0, 64)}`;
  for (const character of sample) {
    hash = (hash * 31 + character.charCodeAt(0)) | 0;
  }
  return `tool-result-${content.kind}-${index}-${hash}`;
}

function contentKeyValue(content: Exclude<ToolResultContent, { kind: 'json' }>) {
  switch (content.kind) {
    case 'audio':
    case 'resource':
      return content.fallbackText;
    case 'code':
    case 'markdown':
    case 'text':
      return content.content;
    case 'image':
      return content.data;
    case 'resource-link':
      return content.uri;
  }
}
