import { hasMessagePartValue, MessagePart, Typography } from '@cherrystudio/ui/components';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { MessageDetailText, MessageDetailValue } from '@/frontend/components/MessageDetail';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { getBuiltInToolDisplay } from './builtInTool/builtInToolDisplay';
import { DeferredToolOutputBoundary } from './DeferredToolOutputBoundary';
import { ToolActivityImageStrip } from './ToolActivityImageStrip';
import { extractToolImages } from './toolImageAttachments';
import {
  getToolDisplayState,
  getToolName,
  getToolStatusTone,
  type ToolMessagePart,
  type ToolPartDetailProps,
} from './toolPartState';
import { ToolProgress } from './ToolProgress';
import { textToolResultContent, type ToolResultContent } from './toolResultContent';
import { ToolResultContentRenderer } from './ToolResultContentRenderer';

type GenericToolPartProps = ToolPartDetailProps & {
  /** Tool-specific live status, such as scan recognition progress. */
  runningStatusText?: string;
};

export function GenericToolPart({ runningStatusText, ...detailProps }: GenericToolPartProps) {
  const { part } = detailProps;
  const { t } = useTranslation();
  const toolName = getToolName(part);
  const toolDisplay = getBuiltInToolDisplay(toolName);
  const title = getToolLabel(part, toolDisplay?.titleKey, t);
  // The app closed this call out when the turn ended; that is not a tool failure.
  const isSettledByApp = readCherryMeta(part)?.settledByApp === true;
  const statusText = isSettledByApp
    ? t('chat.tool.unfinished')
    : (runningStatusText ??
      // Live calls mean the tool is executing, not waiting on its input.
      (part.state === 'input-available' && part.progress
        ? t('chat.tool.running')
        : getToolStatusText(part, t)));
  const toolImages = useMemo(() => extractToolImages([part]), [part]);

  return (
    <MessagePart.Tool
      state={getToolDisplayState(part)}
      statusText={statusText}
      statusTone={isSettledByApp ? 'warning' : getToolStatusTone(part)}
      testID="tool-part"
      title={title}
      titleAnimation={
        part.state === 'input-streaming' && toolName === 'edit_file' ? 'none' : 'shimmer'
      }
      trailingAccessory={
        toolImages.length > 0 ? <ToolActivityImageStrip images={toolImages} /> : undefined
      }
    >
      {part.progress ? <ToolProgress progress={part.progress} /> : null}
      <DeferredToolOutputBoundary {...detailProps}>
        {(resolvedPart) =>
          resolvedPart.state === 'output-available' ? (
            <GenericToolContent output={resolvedPart.output} />
          ) : null
        }
      </DeferredToolOutputBoundary>
      {part.state === 'output-error' && isSettledByApp ? (
        <Typography.Description selectable>
          {t('chat.tool.unfinishedDetail')}
        </Typography.Description>
      ) : null}
      {part.state === 'output-error' && !isSettledByApp ? (
        <MessageDetailText
          tone="danger"
          title={t('chat.tool.error')}
          value={part.errorText || t('chat.tool.callError')}
        />
      ) : null}
      {shouldShowNoDetails(part) ? (
        <Typography.Description selectable>{t('chat.tool.noOutput')}</Typography.Description>
      ) : null}
      <MessageDetailValue title={t('chat.tool.arguments')} value={part.input} />
    </MessagePart.Tool>
  );
}

export function GenericToolContent({ output }: { output: unknown }) {
  const { t } = useTranslation();

  if (!hasMessagePartValue(output)) {
    return <Typography.Description selectable>{t('chat.tool.noOutput')}</Typography.Description>;
  }

  return (
    <ToolResultContentRenderer
      title={t('chat.tool.output')}
      contents={[genericToolResultContent(output)]}
      imageAccessibilityLabel={t('chat.attachments.image')}
    />
  );
}

function genericToolResultContent(output: unknown): ToolResultContent {
  if (typeof output === 'string') {
    return textToolResultContent(output);
  }

  if (
    output === null ||
    typeof output === 'boolean' ||
    typeof output === 'number' ||
    typeof output === 'object'
  ) {
    return { kind: 'json', value: output };
  }

  return { content: String(output), kind: 'text' };
}

function getToolLabel(
  part: ToolMessagePart,
  builtInTitleKey: string | undefined,
  t: ReturnType<typeof useTranslation>['t'],
) {
  if (builtInTitleKey) {
    return t(builtInTitleKey);
  }

  const title = part.title?.trim();
  if (title) return title;

  return getToolName(part);
}

function getToolStatusText(part: ToolMessagePart, t: ReturnType<typeof useTranslation>['t']) {
  if (part.state === 'input-streaming') {
    return t('chat.tool.preparingInput');
  }

  if (part.state === 'input-available') {
    return t('chat.tool.inputReady');
  }

  if (part.state === 'approval-requested') {
    return t('chat.tool.approvalRequested');
  }

  if (part.state === 'approval-responded') {
    return part.approval.approved ? t('chat.tool.approved') : t('chat.tool.runDenied');
  }

  if (part.state === 'output-available') {
    return undefined;
  }

  if (part.state === 'output-error') {
    return t('chat.tool.callError');
  }

  return t('chat.tool.runDenied');
}

function shouldShowNoDetails(part: ToolMessagePart) {
  return (
    part.state !== 'output-error' &&
    part.state !== 'output-available' &&
    !hasMessagePartValue(part.input)
  );
}
