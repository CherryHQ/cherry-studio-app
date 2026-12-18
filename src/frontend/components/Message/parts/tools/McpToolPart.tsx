import { MessagePart, Typography } from '@cherrystudio/ui/components';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  McpAppConversationBridge,
  McpAppLauncher,
  useMcpAppConversation,
} from '@/frontend/components/McpApp';
import { MessageDetailText, MessageDetailValue } from '@/frontend/components/MessageDetail';
import {
  type CherryToolMeta,
  readCherryMeta,
  readCherryToolMetadata,
} from '@/shared/data/types/uiParts';

import { DeferredToolOutputBoundary } from './DeferredToolOutputBoundary';
import { McpResourceLink } from './McpResourceLink';
import {
  type NormalizedMcpContent,
  type NormalizedMcpResult,
  normalizeMcpResult,
} from './mcpResult';
import { parseFunctionCallToolName } from './mcpToolName';
import { ToolActivityImageStrip } from './ToolActivityImageStrip';
import { extractToolImages } from './toolImageAttachments';
import {
  getToolDisplayState,
  getToolName,
  getToolStatusTone,
  isRecord,
  type ToolPartDetailProps,
  type ToolMessagePart,
} from './toolPartState';
import { textToolResultContent, type ToolResultContent } from './toolResultContent';
import { ToolResultContentRenderer } from './ToolResultContentRenderer';

export function McpToolPart(detailProps: ToolPartDetailProps) {
  const { part } = detailProps;
  const { t } = useTranslation();
  const conversation = useMcpAppConversation();
  const toolName = getToolName(part);
  const toolMetadata = readCherryToolMetadata(part)?.tool;
  const title = getMcpToolTitle(part, toolName, toolMetadata);
  const isRemoteError =
    part.state === 'output-available' && isRecord(part.output) && part.output.isError === true;
  const statusText = getMcpToolStatusText(part, isRemoteError, t);
  const toolImages = useMemo(() => extractToolImages([part]), [part]);

  return (
    <MessagePart.Tool
      state={getToolDisplayState(part)}
      statusText={statusText}
      statusTone={getToolStatusTone(
        part,
        readCherryMeta(part)?.settledByApp || part.state === 'output-error' || isRemoteError,
      )}
      testID="mcp-tool-part"
      title={title}
      trailingAccessory={
        toolImages.length > 0 ? <ToolActivityImageStrip images={toolImages} /> : undefined
      }
    >
      <DeferredToolOutputBoundary {...detailProps}>
        {(resolvedPart) => (
          <McpAppConversationBridge value={conversation}>
            {resolvedPart.state === 'output-available' && resolvedPart.mcpApp ? (
              <McpAppLauncher
                reference={resolvedPart.mcpApp}
                input={resolvedPart.input}
                result={resolvedPart.output}
              />
            ) : null}
            {resolvedPart.state === 'output-available' ? (
              <McpOutputSection
                normalized={normalizeMcpResult(resolvedPart.output)}
                source={resolvedPart.mcpSource}
              />
            ) : null}
            {readCherryMeta(resolvedPart)?.settledByApp ? (
              <MessageDetailText
                tone="danger"
                title={t('chat.mcpTool.response')}
                value={t('chat.mcpTool.unfinishedDetail')}
              />
            ) : resolvedPart.state === 'output-error' ? (
              <MessageDetailText
                tone="danger"
                title={t('chat.mcpTool.response')}
                value={resolvedPart.errorText}
              />
            ) : null}
            <MessageDetailValue title={t('chat.mcpTool.arguments')} value={resolvedPart.input} />
          </McpAppConversationBridge>
        )}
      </DeferredToolOutputBoundary>
    </MessagePart.Tool>
  );
}

export function McpOutputSection({
  normalized,
  source,
}: {
  normalized: NormalizedMcpResult;
  source?: ToolMessagePart['mcpSource'];
}) {
  const { t } = useTranslation();
  const visibleContent = normalized.content.flatMap((content) => toToolResultContent(content, t));

  if (visibleContent.length === 0) {
    return <Typography.Description selectable>{t('chat.mcpTool.noOutput')}</Typography.Description>;
  }

  return (
    <ToolResultContentRenderer
      title={t('chat.mcpTool.response')}
      tone={normalized.isError ? 'danger' : undefined}
      contents={visibleContent}
      imageAccessibilityLabel={t('chat.attachments.image')}
      renderResourceLink={
        source
          ? (content) => <McpResourceLink source={source} uri={content.uri} label={content.label} />
          : undefined
      }
    />
  );
}

function toToolResultContent(
  content: NormalizedMcpContent,
  t: ReturnType<typeof useTranslation>['t'],
): ToolResultContent[] {
  switch (content.kind) {
    case 'audio':
      return [
        {
          fallbackText: t('chat.mcpTool.audioUnavailable', { mimeType: content.mimeType }),
          kind: 'audio',
        },
      ];
    case 'image':
      return [content];
    case 'json':
      return [content];
    case 'resource': {
      if (content.text !== undefined) {
        if (!content.text.trim()) return [];
        return [textToolResultContent(content.text, codeLanguageForMimeType(content.mimeType))];
      }
      return [
        {
          fallbackText: t('chat.mcpTool.resourceUnavailable', {
            mimeType: content.mimeType,
            uri: content.uri,
          }),
          kind: 'resource',
        },
      ];
    }
    case 'resource-link':
      return [
        {
          kind: 'resource-link',
          label: t('chat.mcpTool.resourceLink', {
            mimeType: content.mimeType,
            uri: content.uri,
          }),
          uri: content.uri,
        },
      ];
    case 'text':
      return content.text.trim() ? [textToolResultContent(content.text)] : [];
  }
}

const CODE_LANGUAGE_BY_MIME_TYPE = new Map<string, string>([
  ['application/javascript', 'javascript'],
  ['application/json', 'json'],
  ['application/typescript', 'typescript'],
  ['application/x-sh', 'bash'],
  ['application/x-shellscript', 'bash'],
  ['application/yaml', 'yaml'],
  ['text/css', 'css'],
  ['text/html', 'html'],
  ['text/markdown', 'markdown'],
  ['text/x-c', 'c'],
  ['text/x-go', 'go'],
  ['text/x-java', 'java'],
  ['text/x-python', 'python'],
  ['text/x-rust', 'rust'],
  ['text/x-tsx', 'tsx'],
  ['text/yaml', 'yaml'],
]);

function codeLanguageForMimeType(mimeType: string) {
  return CODE_LANGUAGE_BY_MIME_TYPE.get(mimeType.split(';')[0]?.trim().toLowerCase() ?? '');
}

export function isMcpToolPart(part: ToolMessagePart) {
  return (
    readCherryToolMetadata(part)?.tool?.type === 'mcp' ||
    parseFunctionCallToolName(getToolName(part)) !== null
  );
}

function getMcpToolTitle(
  part: ToolMessagePart,
  toolName: string,
  toolMetadata: CherryToolMeta['tool'],
) {
  const parsed = parseFunctionCallToolName(toolName);
  const serverName = toolMetadata?.serverName?.trim();
  if (serverName) return `${serverName}: ${parsed?.toolPart ?? toolName}`;
  if (parsed) return `${parsed.serverPart}: ${parsed.toolPart}`;

  const title = part.title?.trim();
  return title || toolName;
}

function getMcpToolStatusText(
  part: ToolMessagePart,
  isRemoteError: boolean,
  t: ReturnType<typeof useTranslation>['t'],
) {
  if (part.state === 'input-streaming') return t('chat.mcpTool.preparingInput');
  if (part.state === 'input-available') return t('chat.mcpTool.inputReady');
  if (part.state === 'approval-requested') return t('chat.mcpTool.approvalRequested');
  if (part.state === 'approval-responded') {
    return part.approval.approved ? t('chat.mcpTool.approved') : t('chat.mcpTool.runDenied');
  }
  if (part.state === 'output-available') {
    return isRemoteError ? t('chat.mcpTool.callError') : undefined;
  }
  if (readCherryMeta(part)?.settledByApp) return t('chat.mcpTool.unfinished');
  if (part.state === 'output-error') return t('chat.mcpTool.callError');
  if (part.state === 'output-denied') return t('chat.mcpTool.runDenied');

  assertHandled(part);
  return '';
}

function assertHandled(_part: never): void {}
