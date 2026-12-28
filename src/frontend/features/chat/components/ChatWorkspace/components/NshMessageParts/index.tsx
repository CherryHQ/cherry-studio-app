import {
  type MessagePartSummaryProps,
  type NshPartBinding,
  type NshTranscriptPart,
} from '@cherrystudio/ui/components';
import { createCodeBlockMarkdown, normalizeLatexDelimiters } from '@cherrystudio/ui/markdown';
import { memo, useLayoutEffect, type ReactNode } from 'react';

import {
  isThinkingGroup,
  MessageWebSearchContext,
  useMessageWebSearchStore,
  usePendingInputReason,
  ReasoningDetailProvider,
  sameMessageProcess,
  ToolPartSummary,
  useMessageProcess,
  useMessageProcessElapsed,
  useReasoningSummary,
  useSourceGroup,
  useSubagentProcess,
  useToolGroupPresentation,
  type MessageListItem,
  type ToolMessagePart,
} from '@/frontend/components/Message';
import { compactionMarker, isToolMessagePart } from '@/frontend/components/Message/body';
import { answerLabels, projectAnswer } from '@/frontend/components/Message/interactive/text';
import { useI18n } from '@/frontend/i18n';
import { stripInternalCitationTokens } from '@/frontend/utils/messageCitations';

import { ConversationMessageContent } from '../../../ConversationMessageContent';
import { useChatMessageRow } from '../../context/ChatMessageRowContext';
import type { NshMessageParts as Parts } from '../../utils/nshRows';

type Slot = { id: string; bind: NshPartBinding };
type Item = Parts['items'][number];
type Content = Slot & {
  message: MessageListItem;
  messageParts: Parts['parts'];
  citationText: Parts['citations']['textByPartIndex'];
};
type ProcessProps = Content & { items: Parts['items']; renderMode: 'markdown' };

export function NshMessageParts({
  message,
  activity,
  ...slot
}: Slot & { message: MessageListItem; activity: Parts }) {
  const state = useChatMessageRow(message.id);
  const { items, parts, tools, citations } = activity;
  const search = useMessageWebSearchStore(parts);
  const content = {
    ...slot,
    message,
    messageParts: parts,
    citationText: citations.textByPartIndex,
  };
  return (
    <ConversationMessageContent tools={state.tools} messageState={state.messageState}>
      <MessageWebSearchContext value={search}>
        {items.length ? <Process {...content} renderMode="markdown" items={items} /> : null}
        {tools.map((item) => (
          <Activity key={item.key} {...content} item={item} />
        ))}
      </MessageWebSearchContext>
    </ConversationMessageContent>
  );
}

export function NshSources({
  message,
  activity,
  id,
  bind,
}: Slot & { message: MessageListItem; activity: Parts }) {
  const { sources, label, open, detail } = useSourceGroup({
    parts: activity.parts,
    additionalSources: message.data.citationSources,
    citationNumberBySourceId: activity.citations.sourceNumberById,
  });
  useLayoutEffect(() =>
    sources.length ? bind(id, 'sources', { kind: 'source', label }, open) : undefined,
  );
  return detail;
}

export function NshInputReason({
  fileEntryIds,
  ...slot
}: Slot & { fileEntryIds: readonly string[] }) {
  const reason = usePendingInputReason(fileEntryIds);
  return reason ? (
    <Binding {...slot} name="input" part={{ kind: 'pending', label: reason }} />
  ) : null;
}

export function Binding({
  id,
  bind,
  name,
  part,
  onPress,
}: Slot & { name: string; part: NshTranscriptPart; onPress?: () => void }) {
  useLayoutEffect(() => bind(id, name, part, onPress));
  return null;
}

const itemName = (item: Item) => 'activity:' + item.index;

function ProcessHeader({
  startedAt,
  part,
  ...slot
}: Slot & { startedAt?: number; part: NshTranscriptPart; onPress?: () => void }) {
  const elapsed = useMessageProcessElapsed(startedAt, startedAt !== undefined);
  return <Binding {...slot} name="process" part={{ ...part, detail: elapsed ?? part.detail }} />;
}

const Process = memo(
  function Process(props: ProcessProps) {
    const { items, message, id, bind } = props;
    const process = useMessageProcess(props);
    const { expanded, groups, delegated, isStreaming, latestActivityPart } = process;
    const renderItem = (item: Item) => (
      <Activity
        {...props}
        key={item.key}
        item={item}
        latest={latestActivityPart}
        compact={!isStreaming}
      />
    );
    return (
      <ReasoningDetailProvider items={items} message={message}>
        {delegated.length ? (
          <Delegated {...props} process={process} />
        ) : (
          <>
            <ProcessHeader
              id={id}
              bind={bind}
              startedAt={process.startedAt}
              part={{
                kind: 'process',
                label: process.title,
                detail: process.statusText,
                tone: process.showWriteIssue ? 'warning' : 'default',
                running: isStreaming,
                expanded,
                children: expanded
                  ? groups.map((group) =>
                      group.kind === 'part'
                        ? itemName(group.item)
                        : 'group:' + group.items[0].index,
                    )
                  : undefined,
              }}
              onPress={isStreaming ? undefined : () => process.setUserExpanded(!expanded)}
            />
            {expanded &&
              groups.map((group) => {
                if (group.kind === 'part') return renderItem(group.item);
                const first = group.items[0];
                const open = process.expandedGroups[first.key] ?? false;
                return (
                  <Group
                    key={first.key}
                    id={id}
                    bind={bind}
                    name={'group:' + first.index}
                    expanded={open}
                    toggle={() => process.onGroupExpandedChange(first.key, !open)}
                    tools={group.tools}
                    items={group.items}
                    isStreaming={isStreaming}
                    isThinking={isThinkingGroup(group.items, latestActivityPart)}
                  >
                    {open && group.items.map(renderItem)}
                  </Group>
                );
              })}
          </>
        )}
      </ReasoningDetailProvider>
    );
  },
  (a, b) => a.id === b.id && a.bind === b.bind && sameMessageProcess(a, b),
);

function Delegated({
  process,
  ...props
}: ProcessProps & { process: ReturnType<typeof useMessageProcess> }) {
  const { message, items, id, bind } = props;
  const { expanded, setExpanded, otherActivity, title, running, tone, statusText } =
    useSubagentProcess({
      messageId: message.id,
      messageStatus: message.status,
      tools: process.delegated,
      autoCollapse: process.isAutoCollapseEnabled,
      otherActivity: process.otherActivity,
    });
  const toggle = () => setExpanded(!expanded);
  const content =
    expanded &&
    items.map((item) => (
      <Activity {...props} key={item.key} item={item} latest={process.latestActivityPart} />
    ));
  if (otherActivity)
    return (
      <Group
        id={id}
        bind={bind}
        name="process"
        expanded={expanded}
        toggle={toggle}
        tools={[otherActivity]}
        items={items}
        isStreaming
        isThinking={false}
      >
        {content}
      </Group>
    );
  return (
    <>
      <Binding
        id={id}
        bind={bind}
        name="process"
        part={{
          kind: 'group',
          icon: 'tasks',
          label: title,
          running,
          tone,
          detail: statusText,
          expanded,
          children: expanded ? items.map(itemName) : undefined,
        }}
        onPress={toggle}
      />
      {content}
    </>
  );
}

function Group({
  id,
  bind,
  name,
  expanded,
  toggle,
  items,
  children,
  ...props
}: Slot & {
  name: string;
  expanded: boolean;
  toggle: () => void;
  items: Item[];
  tools: ToolMessagePart[];
  isThinking: boolean;
  isStreaming: boolean;
  children: ReactNode;
}) {
  const { title, statusText, statusTone, thinking, icon, isRunning } =
    useToolGroupPresentation(props);
  return (
    <>
      <Binding
        id={id}
        bind={bind}
        name={name}
        part={{
          kind: 'group',
          label: title,
          detail: statusText,
          tone: statusTone,
          icon: thinking ? 'brain' : (icon ?? 'wrench'),
          running: isRunning,
          compact: !props.isStreaming,
          expanded,
          children: expanded ? items.map(itemName) : undefined,
        }}
        onPress={toggle}
      />
      {children}
    </>
  );
}

function Reasoning({
  part,
  running,
  partId,
  compact,
  ...slot
}: Slot & {
  part: Extract<Item['part'], { type: 'reasoning' }>;
  running: boolean;
  partId: string;
  compact?: boolean;
  name: string;
}) {
  const { openDetail, statusText, visible } = useReasoningSummary(part, running);
  if (!visible) return null;
  return (
    <Binding
      {...slot}
      part={{ kind: 'group', label: statusText, running, compact }}
      onPress={() => openDetail?.(partId)}
    />
  );
}

function Activity({
  id,
  bind,
  message,
  citationText,
  item,
  compact,
  latest,
}: Content & { item: Item; compact?: boolean; latest?: Item['part'] }) {
  const { t, format } = useI18n();
  const { part, key, index } = item;
  const slot = { id, bind, name: itemName(item) };
  if (isToolMessagePart(part)) {
    const trigger = ({
      title,
      statusTone,
      statusText,
      state,
      onPress,
    }: MessagePartSummaryProps) => (
      <Binding
        {...slot}
        part={{
          kind: 'activity',
          label: title,
          detail: statusText,
          tone: statusTone,
          running: state === 'running',
          compact,
        }}
        onPress={onPress}
      />
    );
    return (
      <ToolPartSummary
        renderTrigger={trigger}
        messageId={message.id}
        sessionId={message.agentSessionId}
        part={part}
        partId={key}
      />
    );
  }
  const pending = message.status === 'pending';
  if (part.type === 'reasoning')
    return (
      <Reasoning
        part={part}
        {...slot}
        compact={compact}
        partId={key}
        running={pending && part === latest && part.state === 'streaming'}
      />
    );
  if (part.type === 'data-compaction-anchor')
    return (
      <Binding {...slot} part={{ kind: 'marker', label: compactionMarker(part.data, t).label }} />
    );
  // Earlier prose is read-only. Project its own block in isolation since the
  // interactive scope covers the final answer only.
  const preview =
    part.type === 'text' && /openui-lang/i.test(part.text)
      ? projectAnswer(
          [part],
          message.id,
          { labels: answerLabels(t, format) },
          'markdown',
        ).replacements.get(0)
      : undefined;
  const text =
    part.type === 'text'
      ? stripInternalCitationTokens(
          preview ?? citationText.get(index)?.markdown ?? part.text,
          'markdown',
        )
      : part.type === 'data-code'
        ? createCodeBlockMarkdown(part.data.content, part.data.language)
        : part.type === 'data-compact' || part.type === 'data-translation'
          ? part.data.content
          : '';
  return text ? (
    <Binding
      {...slot}
      part={{ kind: 'prose', label: normalizeLatexDelimiters(text, pending), running: pending }}
    />
  ) : null;
}
