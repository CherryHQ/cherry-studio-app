import BrainIcon from '@cherrystudio/app-icons/icons/brain';
import WrenchIcon from '@cherrystudio/app-icons/icons/wrench';
import { MessagePart } from '@cherrystudio/ui/components';
import { useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { memo, type ReactNode } from 'react';

import { useI18n } from '@/frontend/i18n';
import { getBuiltInToolTitleKey } from '@/shared/data/builtInTools/titles';

import { applicationToolSummary, processApplicationSummary } from '../applicationToolSummary';
import { getBuiltInToolDisplay } from '../builtInTool/builtInToolDisplay';
import { getToolActivityTitle } from '../toolActivityTitle';
import {
  deriveToolGroupSummary,
  getBuiltInToolLookupName,
  getToolDisplayState,
  getToolName,
  hasFileWriteIssue,
  type ToolMessagePart,
} from '../toolPartState';
import { useToolTitle } from '../ToolRendererContext';
import { useAudioTranscriptionStatus } from '../useAudioTranscriptionStatus';
import { useReadFileOcrStatus } from '../useReadFileOcrStatus';
import { useToolGroupActivity } from '../useToolGroupActivity';

type ToolGroupPartProps = {
  children: ReactNode;
  expanded: boolean;
  isStreaming: boolean;
  isThinking: boolean;
  onExpandedChange: (expanded: boolean) => void;
  tools: readonly ToolMessagePart[];
};

function getPreparationStatusKey(part: ToolMessagePart) {
  const name = getBuiltInToolLookupName(part) ?? getToolName(part);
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
    children,
    expanded,
    isStreaming,
    isThinking,
    onExpandedChange,
    tools,
  }: ToolGroupPartProps) {
    const { t, format } = useI18n();
    const getTitle = useToolTitle();
    const handleDisclosureToggle = useMessageListDisclosureToggle();
    const summary = deriveToolGroupSummary(tools);
    const isRunning = isStreaming && (isThinking || summary.state === 'running');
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
    const receipt =
      !isRunning && !awaitingTool ? processApplicationSummary(tools, t, format) : undefined;
    let activity: string;
    if (showThinking) {
      activity = thinkingTitle;
    } else if (nested) {
      const titleKey = getBuiltInToolTitleKey(nested.name);
      activity = titleKey ? t(titleKey) : (nested.title ?? nested.name);
    } else if (receipt) {
      activity = receipt.title;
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
    const toolName =
      nested?.name ??
      (visibleTool
        ? (getBuiltInToolLookupName(visibleTool) ?? getToolName(visibleTool))
        : undefined);
    const preparationKey =
      activeTool && !showThinking && !nested ? getPreparationStatusKey(activeTool) : undefined;
    const liveStatusText = summary.approvalCount
      ? t('chat.toolGroup.approvalCount', { count: summary.approvalCount })
      : (ocrStatus ?? transcriptionStatus ?? (preparationKey ? t(preparationKey) : undefined));
    const countStatusText =
      tools.length > 1 ? t('chat.toolGroup.title', { count: tools.length }) : undefined;
    const showWriteIssue = !isRunning && !liveStatusText && hasFileWriteIssue(tools);
    const statusText = showWriteIssue
      ? t('chat.process.fileWriteIssue')
      : (liveStatusText ??
        receipt?.summary ??
        (!isRunning && !summary.dangerCount
          ? applicationToolSummary(visibleTool, t, format)
          : undefined) ??
        countStatusText);
    const display = useToolGroupActivity(
      activity,
      toolName,
      isRunning && !liveStatusText && summary.dangerCount === 0,
    );
    const presentation = display.toolName ? getBuiltInToolDisplay(display.toolName) : undefined;

    return (
      <MessagePart.ToolGroup
        expanded={expanded}
        icon={
          !display.toolName && display.title === thinkingTitle
            ? BrainIcon
            : (presentation?.icon ?? WrenchIcon)
        }
        imageSource={presentation?.imageSource}
        onDisclosureToggle={handleDisclosureToggle}
        onExpandedChange={onExpandedChange}
        state={isRunning ? 'running' : 'complete'}
        statusText={statusText}
        statusTone={summary.approvalCount || showWriteIssue ? 'warning' : 'default'}
        title={display.title}
      >
        {children}
      </MessagePart.ToolGroup>
    );
  },
  (previous, next) =>
    previous.expanded === next.expanded &&
    previous.isStreaming === next.isStreaming &&
    previous.isThinking === next.isThinking &&
    previous.onExpandedChange === next.onExpandedChange &&
    previous.children === next.children &&
    (previous.tools === next.tools ||
      (previous.tools.length === next.tools.length &&
        previous.tools.every((tool, index) => tool === next.tools[index]))),
);
