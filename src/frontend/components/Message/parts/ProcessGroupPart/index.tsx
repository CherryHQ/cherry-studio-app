import { MessagePart } from '@cherrystudio/ui/components';
import { useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { memo, type ReactNode, useCallback, useMemo, useState } from 'react';

import { usePreference } from '@/frontend/data/hooks';
import { useI18n } from '@/frontend/i18n';
import type { ResolvedCitationText } from '@/frontend/utils/messageCitations';
import { getMessageProcessDurationMs } from '@/frontend/utils/messageProcessDuration';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import type { MessageListItem } from '../../types';
import { MessagePartRenderer } from '../MessagePartRenderer';
import type { MessagePartRenderMode } from '../MessageParts';
import {
  findLatestActivityPart,
  groupMessageProcessItems,
  type MessageProcessItem,
} from '../partitionMessageParts';
import { SubagentProcess } from '../tools/SubagentProcess';
import { ToolGroupPart } from '../tools/ToolGroupPart';
import {
  getToolDisplayState,
  getToolName,
  hasFileWriteIssue,
  isSubagentToolPart,
  type ToolMessagePart,
} from '../tools/toolPartState';
import { useMessageProcessElapsed } from '../useMessageProcessElapsed';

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
  const { t } = useI18n();
  const durationMs = getProcessDuration(stats, parts);
  return durationMs === undefined
    ? t('chat.process.title')
    : t('chat.process.duration', { seconds: Math.max(1, Math.round(durationMs / 1000)) });
}

function ProcessElapsedLabel({ startedAt }: { startedAt: number }) {
  return useMessageProcessElapsed(startedAt, true) ?? null;
}

export function useMessageProcess({
  items,
  message,
  messageParts,
}: Pick<ProcessGroupPartProps, 'items' | 'message' | 'messageParts'>) {
  const { t } = useI18n();
  const [isAutoCollapseEnabled] = usePreference('chat.process.auto_collapse');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [userExpanded, setUserExpanded] = useState<boolean>();
  const isStreaming = message.status === 'pending';
  const groups = useMemo(() => groupMessageProcessItems(items), [items]);
  const tools = useMemo(
    () => groups.flatMap((group) => (group.kind === 'tools' ? group.tools : [])),
    [groups],
  );
  const latestActivityPart = findLatestActivityPart(messageParts);

  let title: string;
  let statusText: string | undefined;
  let startedAt: number | undefined;
  if (isStreaming) {
    const start =
      message.stats?.runtimeTiming?.startedAt ??
      (message.createdAt ? Date.parse(message.createdAt) : undefined);
    title = t('chat.process.processing');
    if (Number.isFinite(start)) startedAt = start;
  } else {
    const count = tools.length;
    const durationMs = getProcessDuration(
      message.stats,
      items.map(({ part }) => part),
    );
    title = count > 0 ? t('chat.process.toolCalls', { count }) : t('chat.process.processed');
    if (durationMs !== undefined) {
      statusText = t('chat.process.elapsed', {
        seconds: Math.max(1, Math.round(durationMs / 1000)),
      });
    }
  }

  const onGroupExpandedChange = useCallback((key: string, expanded: boolean) => {
    setExpandedGroups((current) => ({ ...current, [key]: expanded }));
  }, []);
  const delegated = tools.filter(
    (tool) =>
      isSubagentToolPart(tool) && !['list_subagents', 'stop_subagent'].includes(getToolName(tool)),
  );
  const expanded =
    isStreaming || (userExpanded ?? (message.status !== 'success' || !isAutoCollapseEnabled));
  const showWriteIssue =
    !expanded &&
    !tools.some((part) => part.state === 'approval-requested') &&
    hasFileWriteIssue(tools);
  const otherActivity =
    delegated.length && isStreaming
      ? tools.findLast(
          (tool) =>
            !isSubagentToolPart(tool) &&
            (getToolDisplayState(tool) === 'running' || tool.state === 'approval-requested'),
        )
      : undefined;
  return {
    otherActivity,
    title,
    statusText: showWriteIssue ? t('chat.process.fileWriteIssue') : statusText,
    startedAt,
    showWriteIssue,
    expanded,
    setUserExpanded,
    isStreaming,
    isAutoCollapseEnabled,
    delegated,
    groups,
    latestActivityPart,
    expandedGroups,
    onGroupExpandedChange,
  };
}

export function isThinkingGroup(
  items: readonly ProcessGroupItem[],
  latestActivityPart: CherryMessagePart | undefined,
) {
  const lastPart = items.at(-1)?.part;
  return (
    lastPart === latestActivityPart &&
    lastPart?.type === 'reasoning' &&
    lastPart.state === 'streaming'
  );
}

export const ProcessGroupPart = memo(function ProcessGroupPart({
  citationText,
  items,
  message,
  messageParts,
  renderMode,
}: ProcessGroupPartProps) {
  const {
    otherActivity,
    title,
    statusText,
    startedAt,
    showWriteIssue,
    expanded,
    setUserExpanded,
    isStreaming,
    isAutoCollapseEnabled,
    delegated,
    groups,
    latestActivityPart,
    expandedGroups,
    onGroupExpandedChange,
  } = useMessageProcess({ items, message, messageParts });
  const handleDisclosureToggle = useMessageListDisclosureToggle();
  const renderItem = ({ index, key, part }: ProcessGroupItem) => (
    <MessagePartRenderer
      isStreaming={isStreaming && (part.type !== 'reasoning' || part === latestActivityPart)}
      key={key}
      messageId={message.id}
      sessionId={message.agentSessionId}
      partId={key}
      part={part}
      renderMode={renderMode}
      resolvedText={citationText.get(index)}
    />
  );

  // Keep the normal process and its tools one tap away without nesting another disclosure.
  if (delegated.length)
    return (
      <SubagentProcess
        key={message.id}
        autoCollapse={isAutoCollapseEnabled}
        otherActivity={otherActivity}
        tools={delegated}
        messageId={message.id}
        messageStatus={message.status}
      >
        {() => items.map(renderItem)}
      </SubagentProcess>
    );
  const content =
    expanded &&
    groups.map((group) => {
      if (group.kind === 'part') return renderItem(group.item);
      const key = group.items[0].key;
      const isThinking = isThinkingGroup(group.items, latestActivityPart);
      const isExpanded = expandedGroups[key] ?? false;
      return (
        <ProcessToolGroup
          key={key}
          expanded={isExpanded}
          groupKey={key}
          isStreaming={isStreaming}
          isThinking={isThinking}
          onGroupExpandedChange={onGroupExpandedChange}
          tools={group.tools}
        >
          {isExpanded ? group.items.map(renderItem) : null}
        </ProcessToolGroup>
      );
    });

  return (
    <MessagePart.Process
      expanded={expanded}
      onDisclosureToggle={handleDisclosureToggle}
      onExpandedChange={setUserExpanded}
      state={isStreaming ? 'running' : 'complete'}
      statusText={
        startedAt !== undefined ? <ProcessElapsedLabel startedAt={startedAt} /> : statusText
      }
      statusTone={showWriteIssue ? 'warning' : undefined}
      title={title}
    >
      {content}
    </MessagePart.Process>
  );
}, sameMessageProcess);

export function sameMessageProcess(previous: ProcessGroupPartProps, next: ProcessGroupPartProps) {
  if (
    previous.renderMode !== next.renderMode ||
    previous.message.id !== next.message.id ||
    previous.message.agentSessionId !== next.message.agentSessionId ||
    previous.message.status !== next.message.status ||
    previous.message.createdAt !== next.message.createdAt ||
    (next.message.status === 'pending'
      ? previous.message.stats?.runtimeTiming?.startedAt !==
        next.message.stats?.runtimeTiming?.startedAt
      : previous.message.stats !== next.message.stats) ||
    previous.items.length !== next.items.length
  )
    return false;

  const previousActivity =
    next.message.status === 'pending' ? findLatestActivityPart(previous.messageParts) : undefined;
  const nextActivity =
    next.message.status === 'pending' ? findLatestActivityPart(next.messageParts) : undefined;
  return previous.items.every(({ index, key, part }, i) => {
    const item = next.items[i];
    return (
      index === item.index &&
      key === item.key &&
      part === item.part &&
      (part.type !== 'reasoning' || (part === previousActivity) === (part === nextActivity)) &&
      (part.type !== 'text' || previous.citationText.get(index) === next.citationText.get(index))
    );
  });
}

function ProcessToolGroup({
  groupKey,
  onGroupExpandedChange,
  ...props
}: {
  groupKey: string;
  onGroupExpandedChange: (key: string, expanded: boolean) => void;
  children: ReactNode;
  expanded: boolean;
  isStreaming: boolean;
  isThinking: boolean;
  tools: readonly ToolMessagePart[];
}) {
  const onExpandedChange = useCallback(
    (expanded: boolean) => onGroupExpandedChange(groupKey, expanded),
    [groupKey, onGroupExpandedChange],
  );
  return <ToolGroupPart {...props} onExpandedChange={onExpandedChange} />;
}
