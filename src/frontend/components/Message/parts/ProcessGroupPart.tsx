import { MessagePart } from '@cherrystudio/ui/components';
import { type ReactNode, useState } from 'react';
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
  const content = groups.map((group) => {
    if (group.kind === 'part') return renderItem(group.item);
    const key = group.items[0].key;
    const lastPart = group.items.at(-1)?.part;
    const isThinking =
      lastPart === latestActivityPart &&
      lastPart?.type === 'reasoning' &&
      lastPart.state === 'streaming';
    return (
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
      </ToolGroupPart>
    );
  });

  let title: string;
  let statusText: ReactNode;
  let defaultExpanded = false;
  if (isStreaming) {
    const startedAt =
      message.stats?.runtimeTiming?.startedAt ??
      (message.createdAt ? Date.parse(message.createdAt) : undefined);
    title = t('chat.process.processing');
    statusText =
      startedAt !== undefined && Number.isFinite(startedAt) ? (
        <ProcessElapsedLabel startedAt={startedAt} />
      ) : undefined;
  } else {
    const count = groups.reduce(
      (total, group) => total + (group.kind === 'tools' ? group.tools.length : 0),
      0,
    );
    const durationMs = getProcessDuration(
      message.stats,
      items.map(({ part }) => part),
    );
    title = count > 0 ? t('chat.process.toolCalls', { count }) : t('chat.process.processed');
    statusText =
      durationMs === undefined
        ? undefined
        : t('chat.process.elapsed', { seconds: Math.max(1, Math.round(durationMs / 1000)) });
    defaultExpanded =
      message.status === 'success'
        ? !isAutoCollapseEnabled
        : Object.values(expandedGroups).some(Boolean);
  }

  return (
    <MessagePart.Process
      defaultExpanded={defaultExpanded}
      onDisclosureToggle={isStreaming ? undefined : handleDisclosureToggle}
      state={isStreaming ? 'running' : 'complete'}
      statusText={statusText}
      title={title}
    >
      {content}
    </MessagePart.Process>
  );
}
