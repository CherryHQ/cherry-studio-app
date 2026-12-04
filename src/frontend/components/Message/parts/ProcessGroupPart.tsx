import { MessagePart } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreference } from '@/frontend/data/hooks';
import type { ResolvedCitationText } from '@/frontend/utils/messageCitations';
import { getMessageProcessDurationMs } from '@/frontend/utils/messageProcessDuration';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { useMessageListDisclosureToggle } from '../list/MessageListDisclosureContext';
import type { MessageListItem } from '../types';
import { MessagePartRenderer } from './MessagePartRenderer';
import type { MessagePartRenderMode } from './MessageParts';
import {
  findLatestActivityPart,
  groupMessageProcessItems,
  type MessageProcessItem,
} from './partitionMessageParts';
import { ToolGroupPart } from './tools/ToolGroupPart';
import { deriveToolGroupSummary } from './tools/toolPartState';
import { useMessageProcessElapsed } from './useMessageProcessElapsed';

type ProcessGroupItem = MessageProcessItem & { key: string };

type ProcessGroupPartProps = {
  citationText: ReadonlyMap<number, ResolvedCitationText>;
  items: readonly ProcessGroupItem[];
  message: MessageListItem;
  messageParts: readonly CherryMessagePart[];
  renderMode: MessagePartRenderMode;
};

function getProcessDuration(stats: MessageListItem['stats'], parts: readonly CherryMessagePart[]) {
  const reasoningDurations = parts.flatMap((part) => {
    if (part.type !== 'reasoning') return [];
    const thinkingMs = readCherryMeta(part)?.thinkingMs;
    return thinkingMs === undefined ? [] : [thinkingMs];
  });
  return getMessageProcessDurationMs(stats, reasoningDurations);
}

/** The reply editor describes its restored process by duration. */
export function useMessageProcessTitle(
  stats: MessageListItem['stats'],
  parts: readonly CherryMessagePart[],
) {
  const { t } = useTranslation();
  const durationMs = getProcessDuration(stats, parts);
  return durationMs === undefined
    ? t('chat.process.title')
    : t('chat.process.duration', { seconds: Math.max(1, Math.round(durationMs / 1000)) });
}

function ProcessElapsedLabel({ startedAt }: { startedAt: number }) {
  return useMessageProcessElapsed(startedAt, true) ?? null;
}

export function ProcessGroupPart({
  citationText,
  items,
  message,
  messageParts,
  renderMode,
}: ProcessGroupPartProps) {
  const { t } = useTranslation();
  const [isAutoCollapseEnabled] = usePreference('chat.process.auto_collapse');
  const handleDisclosureToggle = useMessageListDisclosureToggle();
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const isStreaming = message.status === 'pending';
  const groups = groupMessageProcessItems(items);
  const latestActivityPart = findLatestActivityPart(messageParts);

  const renderItem = ({ index, key, part }: ProcessGroupItem) => (
    <MessagePartRenderer
      isStreaming={isStreaming && (part.type !== 'reasoning' || part === latestActivityPart)}
      key={key}
      messageId={message.id}
      sessionId={message.agentSessionId}
      partId={key}
      messageParts={messageParts}
      part={part}
      renderMode={renderMode}
      resolvedText={citationText.get(index)}
    />
  );
  const content = groups.flatMap((group) => {
    if (group.kind === 'part') return [renderItem(group.item)];
    // Once settled, ProcessGroupPart is already a collapsible disclosure. Unwrapping a
    // single-tool group avoids a redundant third layer and duplicated tool title rows.
    if (!isStreaming && group.tools.length === 1) {
      return group.items.map(renderItem);
    }
    const key = group.items[0].key;
    const lastPart = group.items.at(-1)?.part;
    const isThinking =
      lastPart === latestActivityPart &&
      lastPart?.type === 'reasoning' &&
      lastPart.state === 'streaming';
    return [
      <ToolGroupPart
        key={key}
        expanded={expandedGroups[key] ?? false}
        isStreaming={isStreaming}
        isThinking={isThinking}
        onExpandedChange={(expanded) =>
          setExpandedGroups((current) => ({ ...current, [key]: expanded }))
        }
        tools={group.tools}
      >
        {group.items.map(renderItem)}
      </ToolGroupPart>,
    ];
  });

  if (isStreaming) {
    const startedAt =
      message.stats?.runtimeTiming?.startedAt ??
      (message.createdAt ? Date.parse(message.createdAt) : undefined);
    return (
      <MessagePart.Process
        key="running"
        state="running"
        statusText={
          startedAt !== undefined && Number.isFinite(startedAt) ? (
            <ProcessElapsedLabel startedAt={startedAt} />
          ) : undefined
        }
        title={t('chat.process.processing')}
      >
        {content}
      </MessagePart.Process>
    );
  }

  const allTools = groups.flatMap((group) => (group.kind === 'tools' ? group.tools : []));
  const count = allTools.length;
  const toolSummary = count > 0 ? deriveToolGroupSummary(allTools) : undefined;
  const durationMs = getProcessDuration(
    message.stats,
    items.map(({ part }) => part),
  );
  const elapsedText =
    durationMs === undefined
      ? undefined
      : t('chat.process.elapsed', { seconds: Math.max(1, Math.round(durationMs / 1000)) });
  const outcomeText = toolSummary?.approvalCount
    ? t('chat.toolGroup.approvalCount', { count: toolSummary.approvalCount })
    : toolSummary?.dangerCount
      ? count === 1
        ? t('chat.tool.callError')
        : t('chat.toolGroup.failedCount', { count: toolSummary.dangerCount })
      : undefined;
  const statusText = [outcomeText, elapsedText].filter(Boolean).join(' · ') || undefined;
  const statusTone = toolSummary?.approvalCount
    ? 'warning'
    : toolSummary?.dangerCount
      ? 'danger'
      : undefined;

  return (
    <MessagePart.Process
      key="complete"
      defaultExpanded={
        message.status === 'success'
          ? !isAutoCollapseEnabled
          : Object.values(expandedGroups).some(Boolean)
      }
      onDisclosureToggle={handleDisclosureToggle}
      state="complete"
      statusText={statusText}
      statusTone={statusTone}
      title={count > 0 ? t('chat.process.toolCalls', { count }) : t('chat.process.processed')}
    >
      {content}
    </MessagePart.Process>
  );
}
