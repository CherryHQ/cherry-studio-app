import BotIcon from '@cherrystudio/app-icons/icons/bot';
import BrainIcon from '@cherrystudio/app-icons/icons/brain';
import WrenchIcon from '@cherrystudio/app-icons/icons/wrench';
import { MessagePart } from '@cherrystudio/ui/components';
import { memo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useSubagents, subagentStatus } from '@/frontend/components/Subagent';
import { getBuiltInToolTitleKey } from '@/shared/data/types/builtInToolTitles';

import { useMessageListDisclosureToggle } from '../../list/MessageListDisclosureContext';
import { getBuiltInToolDisplay } from './builtInTool/builtInToolDisplay';
import { getToolActivityTitle } from './toolActivityTitle';
import {
  deriveToolGroupSummary,
  getToolDisplayState,
  getToolName,
  isSubagentToolPart,
  type ToolMessagePart,
} from './toolPartState';
import { useToolTitle } from './ToolRendererContext';
import { useAudioTranscriptionStatus } from './useAudioTranscriptionStatus';
import { useReadFileOcrStatus } from './useReadFileOcrStatus';
import { useToolGroupActivity } from './useToolGroupActivity';

type ToolGroupPartProps = {
  messageId?: string;
  children: ReactNode;
  expanded: boolean;
  isStreaming: boolean;
  isThinking: boolean;
  onExpandedChange: (expanded: boolean) => void;
  tools: readonly ToolMessagePart[];
};

function getPreparationStatusKey(part: ToolMessagePart) {
  const name = getToolName(part);
  if (part.state === 'input-streaming') {
    if (name === 'write_file') return 'chat.builtinTool.file.generating';
    return ['codemode', 'run_js', 'run_office_script'].includes(name)
      ? 'chat.tool.preparingScript'
      : 'chat.tool.preparingInput';
  }
  if (part.executionState === 'pending') return 'chat.tool.inputReady';
  if (name === 'write_file') return 'chat.builtinTool.file.writing';
  return undefined;
}

/** Keep the lightweight summary visible; tool detail readers only mount after a press. */
export const ToolGroupPart = memo(
  function ToolGroupPart({
    messageId,
    children,
    expanded,
    isStreaming,
    isThinking,
    onExpandedChange,
    tools,
  }: ToolGroupPartProps) {
    const { t } = useTranslation();
    const getTitle = useToolTitle();
    const handleDisclosureToggle = useMessageListDisclosureToggle();
    const summary = deriveToolGroupSummary(tools);
    const subagents = tools.length > 0 && tools.every(isSubagentToolPart);
    const { tasks } = useSubagents();
    const pending = subagents
      ? tools.filter((part) => {
          const task = tasks.find(
            (item) => item.originId === messageId && item.callId === part.toolCallId,
          );
          return task
            ? subagentStatus(task).active
            : isStreaming && getToolDisplayState(part) === 'running';
        }).length
      : 0;
    const isRunning = pending > 0 || (isStreaming && (isThinking || summary.state === 'running'));
    const awaitingTool = tools.findLast((part) => part.state === 'approval-requested');
    const activeTool =
      isRunning && !awaitingTool
        ? tools.findLast((part) => getToolDisplayState(part) === 'running')
        : undefined;
    const ocrStatus = useReadFileOcrStatus(activeTool);
    const transcriptionStatus = useAudioTranscriptionStatus(activeTool);
    const showThinking =
      isRunning && isThinking && !awaitingTool && !ocrStatus && !transcriptionStatus;
    const visibleTool =
      awaitingTool ?? (isRunning ? (showThinking ? undefined : activeTool) : tools.at(-1));
    const nested =
      activeTool && !showThinking && activeTool.state !== 'input-streaming'
        ? activeTool.progress?.calls.findLast((call) => call.status === 'running')
        : undefined;
    const thinkingTitle = t('chat.reasoningStatus.thinking');
    let activity: string;
    if (showThinking) {
      activity = thinkingTitle;
    } else if (subagents && (tools.length > 1 || !visibleTool)) {
      activity = t('chat.subagent.title');
    } else if (nested) {
      const titleKey = getBuiltInToolTitleKey(nested.name);
      activity = titleKey ? t(titleKey) : (nested.title ?? nested.name);
    } else if (visibleTool && (awaitingTool || isRunning || tools.length === 1)) {
      activity = getToolActivityTitle(visibleTool, t) ?? getTitle(visibleTool);
    } else if (isRunning) {
      activity = t('chat.toolGroup.running');
    } else {
      const titles = [...new Set(tools.map(getTitle))];
      activity =
        titles.length === 2
          ? t('chat.toolGroup.activities', { first: titles[0], second: titles[1] })
          : titles.length === 1
            ? titles[0]
            : t('chat.toolGroup.activity');
    }
    const toolName = nested?.name ?? (visibleTool ? getToolName(visibleTool) : undefined);
    const preparationKey =
      activeTool && !showThinking && !nested ? getPreparationStatusKey(activeTool) : undefined;
    const liveStatusText = summary.approvalCount
      ? t('chat.toolGroup.approvalCount', { count: summary.approvalCount })
      : (ocrStatus ?? transcriptionStatus ?? (preparationKey ? t(preparationKey) : undefined));
    const countStatusText =
      tools.length > 1 ? t('chat.toolGroup.title', { count: tools.length }) : undefined;
    const progress =
      subagents && tools.length > 1 && isRunning && !showThinking
        ? t('chat.subagent.progress', {
            done: tools.length - pending,
            total: tools.length,
          })
        : undefined;
    const statusText = progress ?? liveStatusText ?? countStatusText;
    const display = useToolGroupActivity(
      activity,
      toolName,
      isRunning && !liveStatusText && !progress && summary.dangerCount === 0,
    );
    const presentation = display.toolName ? getBuiltInToolDisplay(display.toolName) : undefined;

    return (
      <MessagePart.ToolGroup
        expanded={expanded}
        icon={
          !display.toolName && display.title === thinkingTitle
            ? BrainIcon
            : subagents ||
                (display.toolName === 'subagent' && visibleTool && isSubagentToolPart(visibleTool))
              ? BotIcon
              : (presentation?.icon ?? WrenchIcon)
        }
        imageSource={presentation?.imageSource}
        onDisclosureToggle={handleDisclosureToggle}
        onExpandedChange={onExpandedChange}
        state={isRunning ? 'running' : 'complete'}
        statusText={statusText}
        statusTone={summary.approvalCount ? 'warning' : 'default'}
        title={display.title}
      >
        {children}
      </MessagePart.ToolGroup>
    );
  },
  (previous, next) =>
    previous.messageId === next.messageId &&
    previous.expanded === next.expanded &&
    previous.isStreaming === next.isStreaming &&
    previous.isThinking === next.isThinking &&
    previous.onExpandedChange === next.onExpandedChange &&
    previous.children === next.children &&
    (previous.tools === next.tools ||
      (previous.tools.length === next.tools.length &&
        previous.tools.every((tool, index) => tool === next.tools[index]))),
);
