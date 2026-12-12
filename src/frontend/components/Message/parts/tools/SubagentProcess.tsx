import ListChecksIcon from '@cherrystudio/app-icons/icons/list-checks';
import { MessagePart } from '@cherrystudio/ui/components';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { subagentStatus, summarizeSubagents, useSubagents } from '@/frontend/components/Subagent';

import { useMessageListDisclosureToggle } from '../../list/MessageListDisclosureContext';
import { getToolActivityTitle } from './toolActivityTitle';
import { ToolGroupPart } from './ToolGroupPart';
import { incompleteSubagentState, type ToolMessagePart } from './toolPartState';

export function SubagentProcess({
  messageId,
  tools,
  streaming,
  stopped,
  defaultExpanded,
  otherActivity,
  children,
}: {
  messageId: string;
  tools: readonly ToolMessagePart[];
  streaming: boolean;
  stopped: boolean;
  defaultExpanded: boolean;
  otherActivity?: ToolMessagePart;
  children: () => ReactNode;
}) {
  const { t } = useTranslation();
  const { tasks, waiting } = useSubagents();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const preservePosition = useMessageListDisclosureToggle();
  const summary = summarizeSubagents(
    tasks,
    messageId,
    new Set(tools.map((tool) => tool.toolCallId)),
    waiting,
  );
  const current = summary.current;
  if (otherActivity && !summary.active)
    return (
      <ToolGroupPart
        expanded={expanded}
        onExpandedChange={setExpanded}
        isStreaming
        isThinking={false}
        tools={[otherActivity]}
      >
        {expanded ? children() : null}
      </ToolGroupPart>
    );
  let title = t('chat.process.processing');
  let statusText: string | undefined;
  let tone: 'default' | 'warning' = 'default';
  if (stopped || (!streaming && summary.stopped)) {
    title = t('chat.message.stopped');
  } else if (current && streaming) {
    const status = subagentStatus(current, waiting);
    title = current.description;
    statusText = t(status.label);
    if (status.tone === 'warning') tone = 'warning';
  } else if (streaming && summary.active) {
    title = t('chat.subagent.running', { count: summary.active });
  } else if (
    !streaming &&
    (summary.incomplete ||
      tools.some((tool) => tool.state === 'output-error' || tool.state === 'output-denied') ||
      (!summary.total && tools.some((tool) => incompleteSubagentState(tool) !== undefined)))
  ) {
    title = t('chat.subagent.incomplete');
    tone = 'warning';
  } else if (!summary.total) {
    const first = tools[0]!;
    title =
      tools.length === 1
        ? (getToolActivityTitle(first, t) ?? t('chat.subagent.title'))
        : t('chat.subagent.title');
    if (!streaming && tools.every((tool) => tool.state === 'output-available'))
      statusText = t('chat.process.processed');
  } else if (!streaming) {
    title = t('chat.subagent.completed', { count: summary.total });
  }
  return (
    <MessagePart.ToolGroup
      expanded={expanded}
      icon={ListChecksIcon}
      onDisclosureToggle={preservePosition}
      onExpandedChange={setExpanded}
      state={streaming && !stopped ? 'running' : 'complete'}
      statusText={statusText}
      statusTone={tone}
      testID="subagent-process"
      title={title}
    >
      {expanded ? children() : null}
    </MessagePart.ToolGroup>
  );
}
