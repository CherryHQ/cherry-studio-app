import type { ParamValues } from '@cherrystudio/provider-registry';
import { ContentStack } from '@cherrystudio/ui/layout';
import { use } from 'react';

import type { CherryMessagePart } from '@/shared/data/types/message';
import { imageParamsAspectRatio } from '@/shared/utils/imageGenerationParams';

import { PendingImagePart } from '../PendingImagePart';
import { AgentManagementToolPart } from './AgentManagementToolPart';
import { DesktopTaskPipPart } from './DesktopTaskPipPart';
import { EditFileToolPart, isEditFileToolPart } from './EditFileToolPart';
import { FileToolContent } from './FileToolContent';
import { GenericToolPart } from './GenericToolPart';
import { isMcpToolPart, McpToolPart } from './McpToolPart';
import { MessageWebSearchContext } from './MessageWebSearchContext';
import { isMetaToolPart, MetaToolPartRenderer } from './metaTool/MetaToolPartRenderer';
import { MiniAppMutationToolPart } from './MiniAppMutationToolPart';
import { isReadFileToolPart, ReadFileToolPart } from './ReadFileToolPart';
import { isRunJsToolPart, RunJsToolPart } from './RunJsToolPart';
import { SkillToolPart } from './SkillToolPart';
import { SshToolPart } from './SshToolPart';
import { SubagentToolPart } from './SubagentToolPart';
import {
  getToolName,
  isAgentMutationToolPart,
  isDesktopDispatchToolPart,
  isGeneratingImageToolPart,
  isMiniAppMutationToolPart,
  isProviderWebSearchToolPart,
  isSubagentToolPart,
  isUserQuestionToolPart,
  isRecord,
  isWebSearchToolPart,
  type ToolPartDetailProps,
} from './toolPartState';
import { useToolRenderer } from './ToolRendererContext';
import { TranscribeAudioToolPart } from './TranscribeAudioToolPart';
import { UserQuestionPart } from './UserQuestionPart';
import { WebSearchToolPart } from './WebSearchToolPart';
import { isWriteFileToolPart, WriteFileToolPart } from './WriteFileToolPart';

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

  if (
    ['load_skill', 'find_skills', 'install_skill', 'adapt_skill'].includes(getToolName(part) ?? '')
  )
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

  if (isMetaToolPart(part)) {
    return <MetaToolPartRenderer {...detailProps} />;
  }

  if (isMcpToolPart(part)) {
    return <McpToolPart {...detailProps} />;
  }

  if (isWriteFileToolPart(part)) {
    return (
      <ContentStack gap="compact">
        <WriteFileToolPart part={part} />
        <FileToolContent messageId={messageId} part={part} />
      </ContentStack>
    );
  }

  if (isEditFileToolPart(part)) {
    return (
      <ContentStack gap="compact">
        <EditFileToolPart part={part} />
        <FileToolContent messageId={messageId} part={part} />
      </ContentStack>
    );
  }

  if (isReadFileToolPart(part)) {
    return <ReadFileToolPart {...detailProps} />;
  }

  if (getToolName(part) === 'transcribe_audio') {
    return <TranscribeAudioToolPart part={part} />;
  }

  if (isRunJsToolPart(part)) {
    return <RunJsToolPart {...detailProps} />;
  }
  if (getToolName(part) === 'ssh_execute') return <SshToolPart {...detailProps} />;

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

  if (isUserQuestionToolPart(part)) {
    return <UserQuestionPart part={part} />;
  }

  if (isAgentMutationToolPart(part)) {
    return <AgentManagementToolPart {...detailProps} />;
  }

  if (isMiniAppMutationToolPart(part)) {
    return <MiniAppMutationToolPart {...detailProps} />;
  }

  return <GenericToolPart {...detailProps} />;
}
