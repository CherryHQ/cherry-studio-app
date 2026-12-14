import ListChecksIcon from '@cherrystudio/app-icons/icons/list-checks';
import { MessagePart } from '@cherrystudio/ui/components';
import { useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { subagentStatus, summarizeSubagents, useSubagents } from '@/frontend/components/Subagent';
import type { MessageStatus } from '@/shared/data/types/message';

import { ToolGroupPart } from './ToolGroupPart';
import { subagentProgress, type ToolMessagePart } from './toolPartState';

export function SubagentProcess({
  messageId,
  tools,
  messageStatus,
  autoCollapse,
  otherActivity,
  children,
}: {
  messageId: string;
  tools: readonly ToolMessagePart[];
  messageStatus: MessageStatus;
  autoCollapse: boolean;
  otherActivity?: ToolMessagePart;
  children: () => ReactNode;
}) {
  const { t } = useTranslation();
  const { tasks, waiting } = useSubagents();
  const [userExpanded, setExpanded] = useState<boolean>();
  const preservePosition = useMessageListDisclosureToggle();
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
