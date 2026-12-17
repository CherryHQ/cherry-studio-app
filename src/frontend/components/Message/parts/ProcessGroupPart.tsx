import { MessagePart } from '@cherrystudio/ui/components';
import { useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { memo, type ReactNode, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreference } from '@/frontend/data/hooks';
import type { ResolvedCitationText } from '@/frontend/utils/messageCitations';
import { getMessageProcessDurationMs } from '@/frontend/utils/messageProcessDuration';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import type { MessageListItem } from '../types';
import { MessagePartRenderer } from './MessagePartRenderer';
import type { MessagePartRenderMode } from './MessageParts';
import {
  findLatestActivityPart,
  groupMessageProcessItems,
  type MessageProcessItem,
} from './partitionMessageParts';
import { SubagentProcess } from './tools/SubagentProcess';
import { ToolActivityImageStrip } from './tools/ToolActivityImageStrip';
import { ToolGroupPart } from './tools/ToolGroupPart';
import { extractToolImages } from './tools/toolImageAttachments';
import {
  getToolDisplayState,
  getToolName,
  hasFileWriteIssue,
  isSubagentToolPart,
  type ToolMessagePart,
} from './tools/toolPartState';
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

export const ProcessGroupPart = memo(
  function ProcessGroupPart({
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
    const [userExpanded, setUserExpanded] = useState<boolean>();
    const isStreaming = message.status === 'pending';
    const groups = useMemo(() => groupMessageProcessItems(items), [items]);
    const tools = useMemo(
      () => groups.flatMap((group) => (group.kind === 'tools' ? group.tools : [])),
      [groups],
    );
    const toolImages = useMemo(() => extractToolImages(tools), [tools]);
    const latestActivityPart = findLatestActivityPart(messageParts);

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

    let title: string;
    let statusText: ReactNode;
    if (isStreaming) {
      const startedAt =
        message.stats?.runtimeTiming?.startedAt ??
        (message.createdAt ? Date.parse(message.createdAt) : undefined);
      title = t('chat.process.processing');
      if (startedAt !== undefined && Number.isFinite(startedAt)) {
        statusText = <ProcessElapsedLabel startedAt={startedAt} />;
      }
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
    // Keep the normal process and its tools one tap away without nesting another disclosure.
    const delegated = tools.filter(
      (tool) =>
        isSubagentToolPart(tool) &&
        !['list_subagents', 'stop_subagent'].includes(getToolName(tool)),
    );
    if (delegated.length)
      return (
        <SubagentProcess
          key={message.id}
          autoCollapse={isAutoCollapseEnabled}
          otherActivity={
            isStreaming
              ? tools.findLast(
                  (tool) =>
                    !isSubagentToolPart(tool) &&
                    (getToolDisplayState(tool) === 'running' ||
                      tool.state === 'approval-requested'),
                )
              : undefined
          }
          tools={delegated}
          messageId={message.id}
          messageStatus={message.status}
        >
          {() => items.map(renderItem)}
        </SubagentProcess>
      );
    const expanded =
      isStreaming || (userExpanded ?? (message.status !== 'success' || !isAutoCollapseEnabled));
    const showWriteIssue =
      !expanded &&
      !tools.some((part) => part.state === 'approval-requested') &&
      hasFileWriteIssue(tools);
    const content =
      expanded &&
      groups.map((group) => {
        if (group.kind === 'part') return renderItem(group.item);
        const key = group.items[0].key;
        const lastPart = group.items.at(-1)?.part;
        const isThinking =
          lastPart === latestActivityPart &&
          lastPart?.type === 'reasoning' &&
          lastPart.state === 'streaming';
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
        statusText={showWriteIssue ? t('chat.process.fileWriteIssue') : statusText}
        statusTone={showWriteIssue ? 'warning' : undefined}
        title={title}
        trailingAccessory={
          toolImages.length > 0 ? <ToolActivityImageStrip images={toolImages} /> : undefined
        }
      >
        {content}
      </MessagePart.Process>
    );
  },
  (previous, next) => {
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
  },
);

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
