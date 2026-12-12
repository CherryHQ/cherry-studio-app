import { MessagePart } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { MessageDetailText } from '@/frontend/components/MessageDetail';
import { SubagentDetails, useSubagents, subagentStatus } from '@/frontend/components/Subagent';
import { formatCompactNumber } from '@/frontend/utils/compactNumber';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { DeferredToolOutputBoundary } from './DeferredToolOutputBoundary';
import { getToolActivityTitle } from './toolActivityTitle';
import {
  getToolDisplayState,
  getToolStatusTone,
  isRecord,
  type ToolPartDetailProps,
} from './toolPartState';

export function SubagentToolPart(detailProps: ToolPartDetailProps) {
  const { part } = detailProps;
  const { t } = useTranslation();
  const { tasks } = useSubagents();
  const input = isRecord(part.input) ? part.input : undefined;
  const task = tasks.find(
    (item) =>
      item.id === input?.id ||
      (item.callId === part.toolCallId &&
        (!detailProps.messageId || item.originId === detailProps.messageId)),
  );
  const live = task ? subagentStatus(task) : undefined;
  const interrupted = readCherryMeta(part)?.settledByApp === true;
  const prompt =
    isRecord(part.input) && typeof part.input.prompt === 'string' ? part.input.prompt : undefined;
  let status = t('chat.tool.running');
  if (interrupted) status = t('chat.tool.unfinished');
  else if (part.state === 'output-error') status = t('chat.tool.callError');
  else if (part.state === 'output-denied') status = t('chat.tool.runDenied');
  else if (part.state === 'input-streaming') status = t('chat.tool.preparingInput');
  else if (part.executionState === 'pending') status = t('chat.tool.inputReady');
  else if (part.state === 'output-available') status = t('common.done');

  const showTask = task && live && !interrupted && part.state !== 'output-error';
  return (
    <MessagePart.Tool
      state={showTask && live.active ? 'running' : getToolDisplayState(part)}
      statusText={showTask ? t(live.label) : status}
      statusTone={
        showTask && live.retryable
          ? 'danger'
          : interrupted || task?.waiting
            ? 'warning'
            : getToolStatusTone(part)
      }
      testID="subagent-tool-part"
      title={getToolActivityTitle(part, t) ?? t('chat.subagent.title')}
    >
      {showTask ? (
        <SubagentDetails task={task} />
      ) : (
        <DeferredToolOutputBoundary {...detailProps}>
          {(resolved) => {
            if (resolved.state !== 'output-available') return null;
            if (Array.isArray(resolved.output)) {
              return (
                <MessageDetailText
                  title={t('chat.subagent.title')}
                  value={resolved.output
                    .flatMap((item) =>
                      isRecord(item) && typeof item.description === 'string'
                        ? [item.description]
                        : [],
                    )
                    .join('\n')}
                />
              );
            }
            const output = isRecord(resolved.output) ? resolved.output : undefined;
            const report = typeof output?.report === 'string' ? output.report : undefined;
            const tokens = typeof output?.totalTokens === 'number' ? output.totalTokens : 0;
            const title =
              tokens > 0
                ? [
                    t('chat.tool.result'),
                    t('chat.messageUsage.tokensValue', {
                      value: formatCompactNumber(tokens).replace('K', 'k'),
                    }),
                  ].join(' · ')
                : t('chat.tool.result');
            return <MessageDetailText title={title} value={report || t('chat.tool.noOutput')} />;
          }}
        </DeferredToolOutputBoundary>
      )}
      {part.state === 'output-error' ? (
        <MessageDetailText
          title={interrupted ? t('chat.tool.unfinished') : t('chat.tool.error')}
          tone={interrupted ? undefined : 'danger'}
          value={
            interrupted
              ? t('chat.tool.unfinishedDetail')
              : part.errorText || t('chat.tool.callError')
          }
        />
      ) : null}
      {showTask ? null : <MessageDetailText title={t('chat.subagent.task')} value={prompt} />}
    </MessagePart.Tool>
  );
}
