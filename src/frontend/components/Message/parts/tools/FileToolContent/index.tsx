import { DocumentReader } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

import { getFileToolContent } from '../fileToolContentPresentation';
import { useToolInputPreview } from '../ToolInputPreviewContext';
import type { ToolMessagePart } from '../toolPartState';

/** Only this leaf subscribes to file-generation ticks; native work stays bounded by the preview. */
export function FileToolContent({
  messageId,
  part,
}: {
  messageId?: string;
  part: ToolMessagePart;
}) {
  const { t } = useI18n();
  const live = useToolInputPreview(messageId, part.toolCallId);
  const content = getFileToolContent(part, live);
  if (!content) return null;

  return (
    <DocumentReader.Preview
      isCode={content.isCode}
      isStreaming={content.isStreaming}
      name={
        content.excerptStartLine && content.name
          ? t('chat.builtinTool.file.editExcerpt', {
              filename: content.name,
              line: content.excerptStartLine,
            })
          : content.name
      }
      text={content.text}
      testID="file-tool-content"
      streamingTestID="file-tool-generation-preview"
      completedTestID="file-tool-completed-content"
    />
  );
}
