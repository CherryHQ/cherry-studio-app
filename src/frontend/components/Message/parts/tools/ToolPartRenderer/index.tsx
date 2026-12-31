import type { ParamValues } from '@cherrystudio/provider-registry';
import { ContentStack } from '@cherrystudio/ui/layout';
import { use } from 'react';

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
  resolveToolPartPlacement,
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

export function ToolPartRenderer({
  messageId,
  messageParts,
  part,
  partId,
  sessionId,
}: ToolPartDetailProps & { messageParts?: readonly CherryMessagePart[] }) {
  const renderTool = useToolRenderer();
  if (renderTool) return renderTool(part);
  const detailProps = { part, sessionId, messageId, partId };

  if (isDesktopDispatchToolPart(part)) return <DesktopTaskPipPart part={part} />;

  const lookupName = getBuiltInToolLookupName(part);
  const presentation = lookupName ? getBuiltInToolPresentation(lookupName) : undefined;
  if (presentation?.renderer === 'skill') return <SkillToolPart {...detailProps} />;
  if (resolveToolPartPlacement(part) === 'invisible') {
    return null;
  }

  if (isWebSearchToolPart(part)) {
    // The sheet mounts under the root PortalHost. Capture the stable handle in the row.
    const store = use(MessageWebSearchContext);
    return <WebSearchToolPart messageParts={messageParts} part={part} store={store} />;
  }

  if (isSubagentToolPart(part)) return <SubagentToolPart {...detailProps} />;

  if (isMetaToolPart(part)) {
    return <MetaToolPartRenderer {...detailProps} />;
  }

  if (isMcpToolPart(part)) {
    return <McpToolPart {...detailProps} />;
  }

  switch (presentation?.renderer) {
    case 'browser':
      return <BrowserToolPart part={part} />;
    case 'writeFile':
      return (
        <ContentStack gap="compact">
          <WriteFileToolPart part={part} />
          <FileToolContent messageId={messageId} part={part} />
        </ContentStack>
      );
    case 'editFile':
      return (
        <ContentStack gap="compact">
          <EditFileToolPart part={part} />
          <FileToolContent messageId={messageId} part={part} />
        </ContentStack>
      );
    case 'miniAppPack':
      return <MiniAppPackToolPart part={part} />;
    case 'readFile':
      return <ReadFileToolPart {...detailProps} />;
    case 'transcribeAudio':
      return <TranscribeAudioToolPart part={part} />;
    case 'runJs':
      return <RunJsToolPart {...detailProps} />;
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
