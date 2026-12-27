import type { ParamValues } from '@cherrystudio/provider-registry';
import { MessagePart, type MessagePartSummaryProps } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { use, type ReactNode } from 'react';

import { MiniAppPackToolPart } from '@/frontend/components/MiniApp';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { imageParamsAspectRatio } from '@/shared/utils/imageGenerationParams';

import { PendingImagePart } from '../../PendingImagePart';
import { AgentManagementToolPart } from '../AgentManagementToolPart';
import { BrowserToolPart } from '../BrowserToolPart';
import { getBuiltInToolPresentation } from '../builtInTool/definitions';
import { DesktopTaskPipPart } from '../DesktopTaskPipPart';
import { EditFileToolPart } from '../EditFileToolPart';
import { FileToolContent } from '../FileToolContent';
import { GenericToolPart } from '../GenericToolPart';
import { isMcpToolPart, McpToolPart } from '../McpToolPart';
import { MessageWebSearchContext } from '../MessageWebSearchContext';
import { isMetaToolPart, MetaToolPartRenderer } from '../metaTool/MetaToolPartRenderer';
import { ReadFileToolPart } from '../ReadFileToolPart';
import { RunJsToolPart } from '../RunJsToolPart';
import { SkillToolPart } from '../SkillToolPart';
import { SshToolPart } from '../SshToolPart';
import { SubagentToolPart } from '../SubagentToolPart';
import {
  getBuiltInToolLookupName,
  isDesktopDispatchToolPart,
  isGeneratingImageToolPart,
  isProviderWebSearchToolPart,
  isRecord,
  isSubagentToolPart,
  isWebSearchToolPart,
  type ToolPartDetailProps,
} from '../toolPartState';
import { useToolRenderer } from '../ToolRendererContext';
import { TranscribeAudioToolPart } from '../TranscribeAudioToolPart';
import { UserQuestionPart } from '../UserQuestionPart';
import { WebSearchToolPart } from '../WebSearchToolPart';
import { WriteFileToolPart } from '../WriteFileToolPart';

type Props = ToolPartDetailProps & { messageParts?: readonly CherryMessagePart[] };

/** Bind only tool summaries. Even a new inline result renderer must not mount a host row here. */
export function ToolPartSummary({
  renderTrigger,
  ...props
}: Props & {
  renderTrigger: (summary: MessagePartSummaryProps) => ReactNode;
}) {
  return (
    <MessagePart.ToolTrigger value={renderTrigger}>
      <ToolPartRenderer {...props} surface="summary" />
    </MessagePart.ToolTrigger>
  );
}

export function ToolPartRenderer({
  surface = 'inline',
  messageId,
  messageParts,
  part,
  partId,
  sessionId,
}: Props & {
  surface?: 'inline' | 'summary';
}) {
  const renderTool = useToolRenderer();
  if (renderTool) return renderTool(part);
  const detailProps = { part, sessionId, messageId, partId };

  if (surface === 'inline' && isDesktopDispatchToolPart(part))
    return <DesktopTaskPipPart part={part} />;

  const lookupName = getBuiltInToolLookupName(part);
  const presentation = lookupName ? getBuiltInToolPresentation(lookupName) : undefined;
  if (surface === 'inline' && presentation?.renderer === 'skill')
    return <SkillToolPart {...detailProps} />;
  if (isProviderWebSearchToolPart(part)) {
    return null;
  }

  if (isWebSearchToolPart(part)) {
    // The sheet mounts under the root PortalHost. Capture the stable handle in the row.
    const store = use(MessageWebSearchContext);
    return <WebSearchToolPart messageParts={messageParts} part={part} store={store} />;
  }

  if (isSubagentToolPart(part)) return <SubagentToolPart {...detailProps} />;

  if (surface === 'inline' && isMetaToolPart(part)) {
    return <MetaToolPartRenderer {...detailProps} />;
  }

  if (isMcpToolPart(part)) {
    return <McpToolPart {...detailProps} />;
  }

  // These renderers all use MessagePart.Tool, keeping their result readers inside
  // its host-owned sheet. Rich cards and literal command previews are inline-only.
  switch (presentation?.renderer) {
    case 'writeFile':
    case 'editFile': {
      const summary =
        presentation.renderer === 'writeFile' ? (
          <WriteFileToolPart part={part} />
        ) : (
          <EditFileToolPart part={part} />
        );
      if (surface === 'summary') return summary;
      return (
        <ContentStack gap="compact">
          {summary}
          <FileToolContent messageId={messageId} part={part} />
        </ContentStack>
      );
    }
    case 'readFile':
      return <ReadFileToolPart {...detailProps} />;
    case 'transcribeAudio':
      return <TranscribeAudioToolPart part={part} />;
    case 'runJs':
      return <RunJsToolPart {...detailProps} />;
    case 'browser':
      return <BrowserToolPart {...detailProps} />;
  }
  if (surface === 'summary') return <GenericToolPart {...detailProps} />;

  switch (presentation?.renderer) {
    case 'miniAppPack':
      return <MiniAppPackToolPart part={part} />;
    case 'sshExecute':
      return <SshToolPart {...detailProps} />;
    case 'generateImage':
      if (isGeneratingImageToolPart(part)) {
        // Tool input carries the canonical painting params, so it names the shape.
        const params = isRecord(part.input) ? (part.input as ParamValues) : undefined;
        return (
          <PendingImagePart
            aspectRatio={imageParamsAspectRatio(params)}
            testID="chat-image-tool-loader"
          />
        );
      }
      break;
    case 'userQuestion':
      return <UserQuestionPart part={part} />;
    case 'agentMutation':
      return <AgentManagementToolPart {...detailProps} />;
    default:
      break;
  }

  return <GenericToolPart {...detailProps} />;
}
