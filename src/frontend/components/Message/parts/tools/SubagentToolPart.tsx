import CheckIcon from '@cherrystudio/app-icons/icons/check';
import { MessagePart } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { MessageDetailText } from '@/frontend/components/MessageDetail';
import { subagentStatus, useSubagents } from '@/frontend/components/Subagent';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { DeferredToolOutputBoundary } from './DeferredToolOutputBoundary';
import { getToolActivityTitle } from './toolActivityTitle';
import {
  getToolDisplayState,
  getToolStatusTone,
  isRecord,
  incompleteSubagentState,
  type ToolPartDetailProps,
} from './toolPartState';

export function SubagentToolPart(props: ToolPartDetailProps) {
  const { part, messageId } = props;
  const { t } = useTranslation();
  const { tasks, waiting, open } = useSubagents();
  const task = tasks.find((item) => item.originId === messageId && item.callId === part.toolCallId);
  if (task && open) {
    const status = subagentStatus(task, waiting);
    return (
      <MessagePart.Summary
        icon={task.state === 'completed' ? CheckIcon : undefined}
        onPress={() => open(task)}
        state={status.active ? 'running' : 'complete'}
        statusText={t(status.label)}
        statusTone={status.tone}
        title={task.description}
        testID="subagent-tool-part"
      />
    );
  }

  // Copied transcripts have saved receipts but no backing private session.
  const saved = incompleteSubagentState(part);
  const interrupted = readCherryMeta(part)?.settledByApp === true || saved === 'interrupted';
  const error =
    part.state === 'output-error' || part.state === 'output-denied' || saved === 'failed';
  const running = getToolDisplayState(part) === 'running';
  const status =
    saved === 'stopped'
      ? t('chat.message.stopped')
      : interrupted
        ? t('chat.tool.unfinished')
        : error
          ? t('chat.branch.failed')
          : running
            ? t('chat.process.processing')
            : t('chat.process.processed');
  return (
    <MessagePart.Tool
      state={running ? 'running' : 'complete'}
      statusText={status}
      statusTone={interrupted ? 'warning' : getToolStatusTone(part, error)}
      testID="subagent-tool-part"
      title={getToolActivityTitle(part, t) ?? t('chat.subagent.title')}
    >
      <DeferredToolOutputBoundary {...props}>
        {(resolved) => {
          const output = resolved.state === 'output-available' ? resolved.output : undefined;
          const text = Array.isArray(output)
            ? output
                .flatMap((item) =>
                  isRecord(item) && typeof item.description === 'string' ? [item.description] : [],
                )
                .join('\n')
            : isRecord(output) && typeof output.report === 'string'
              ? output.report
              : undefined;
          return <MessageDetailText title={t('chat.tool.result')} value={text || status} />;
        }}
      </DeferredToolOutputBoundary>
    </MessagePart.Tool>
  );
}
