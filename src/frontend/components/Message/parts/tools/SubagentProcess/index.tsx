import ListChecksIcon from '@cherrystudio/app-icons/icons/list-checks';
import { MessagePart } from '@cherrystudio/ui/components';
import { useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { type ReactNode, useState } from 'react';

import { subagentStatus, summarizeSubagents, useSubagents } from '@/frontend/components/Subagent';
import { useI18n } from '@/frontend/i18n';
import type { MessageStatus } from '@/shared/data/types/message';

import { ToolGroupPart } from '../ToolGroupPart';
import { subagentProgress, type ToolMessagePart } from '../toolPartState';

type SubagentProcessProps = {
  messageId: string;
  tools: readonly ToolMessagePart[];
  messageStatus: MessageStatus;
  autoCollapse: boolean;
  otherActivity?: ToolMessagePart;
  children: () => ReactNode;
};

export function useSubagentProcess({
  messageId,
  tools,
  messageStatus,
  autoCollapse,
  otherActivity,
}: Omit<SubagentProcessProps, 'children'>) {
  const { t } = useI18n();
  const { tasks, waiting } = useSubagents();
  const [userExpanded, setExpanded] = useState<boolean>();
  const summary = summarizeSubagents(tasks, messageId, tools.map(subagentProgress), waiting);
  const stopped = messageStatus === 'paused' || summary.stopped;
  const running = messageStatus === 'pending' && summary.active > 0;
  const complete =
    !stopped &&
    messageStatus !== 'error' &&
    !summary.incomplete &&
    tools.every((tool) => tool.state === 'output-available');
  const defaultExpanded = !autoCollapse || !complete;
  // A manual toggle lasts until the next change of the automatic disclosure state.
  if (userExpanded === defaultExpanded) setExpanded(undefined);
  const expanded = userExpanded ?? defaultExpanded;

  const title = t('chat.subagent.progress', { completed: summary.completed, count: summary.total });
  let statusText: string | undefined;
  let tone: 'default' | 'warning' = 'default';
  if (stopped) {
    statusText = t('chat.message.stopped');
  } else if (running && summary.current) {
    const status = subagentStatus(summary.current, waiting);
    statusText = t(status.label);
    if (status.tone === 'warning') tone = 'warning';
  } else if (!running && summary.incomplete) {
    statusText = t('chat.subagent.incomplete');
    tone = 'warning';
  }
  return {
    expanded,
    setExpanded,
    otherActivity: !summary.active ? otherActivity : undefined,
    title,
    running,
    statusText,
    tone,
  };
}

export function SubagentProcess({ children, ...props }: SubagentProcessProps) {
  const preservePosition = useMessageListDisclosureToggle();
  const { expanded, setExpanded, otherActivity, title, running, statusText, tone } =
    useSubagentProcess(props);
  if (otherActivity)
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
  return (
    <MessagePart.ToolGroup
      expanded={expanded}
      icon={ListChecksIcon}
      onDisclosureToggle={preservePosition}
      onExpandedChange={setExpanded}
      state={running ? 'running' : 'complete'}
      statusText={statusText}
      statusTone={tone}
      testID="subagent-process"
      title={title}
    >
      {expanded ? children() : null}
    </MessagePart.ToolGroup>
  );
}
