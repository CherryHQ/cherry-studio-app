import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import {
  BackgroundPressArea,
  Button,
  ContentState,
  MessagePart,
  Typography,
  Glyph,
} from '@cherrystudio/ui/components';
import { useMessageListDisclosureToggle, ContentStack } from '@cherrystudio/ui/layout';
import { keepPreviousData, queryOptions, useQueries, useQuery } from '@tanstack/react-query';
import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import { useCopyDetailText } from '@/frontend/components/MessageDetail';
import { queryKeys, useBackendModule } from '@/frontend/data';
import type { AgentProtocol, AgentReadReasoningInput } from '@/shared/contracts/agent';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { getMessagePartKey } from '../body';
import type { MessageListItem } from '../types';
import { findLatestActivityPart } from './partitionMessageParts';

const ReasoningDetailContext = createContext<((partId: string) => void) | null>(null);
const SHORT_SETTLED_PREVIEW_MAX_CHARS = 280;
const SHORT_SETTLED_PREVIEW_MAX_LINES = 5;

/** Own the sheet above process folding, so settlement cannot interrupt an open reader. */
export function ReasoningDetailProvider({
  children,
  items,
  message,
}: PropsWithChildren<{
  items: readonly { key: string; part: CherryMessagePart }[];
  message: MessageListItem;
}>) {
  const [openedPhase, setOpenedPhase] = useState<number>();
  const phases = useMemo(() => items.filter((item) => item.part.type === 'reasoning'), [items]);
  const latestPhases = useRef(phases);
  useLayoutEffect(() => {
    latestPhases.current = phases;
  }, [phases]);
  const openDetail = useCallback((partId: string) => {
    const index = latestPhases.current.findIndex((item) => item.key === partId);
    if (index >= 0) setOpenedPhase(index);
  }, []);
  // A streamed part receives its committed ID on settlement; its phase position stays the same.
  const selected = openedPhase === undefined ? undefined : phases[openedPhase];
  const part = selected?.part.type === 'reasoning' ? selected.part : undefined;
  const source =
    selected && message.agentSessionId
      ? {
          sessionId: message.agentSessionId,
          messageId: message.id,
          partId: selected.key,
        }
      : undefined;
  const isThinking =
    message.status === 'pending' &&
    part?.state === 'streaming' &&
    part === findLatestActivityPart(message.data.parts ?? []);

  return (
    <ReasoningDetailContext value={openDetail}>
      {children}
      {selected && part ? (
        <ReasoningDetail
          part={part}
          source={source}
          phaseKey={openedPhase}
          isStreaming={isThinking}
          onClose={() => setOpenedPhase(undefined)}
        />
      ) : null}
    </ReasoningDetailContext>
  );
}

type ReasoningPartProps = {
  isStreaming: boolean;
  part: Extract<CherryMessagePart, { type: 'reasoning' }>;
  source?: AgentReadReasoningInput;
  partId?: string;
};

export function ReasoningDetail({
  part,
  source,
  phaseKey,
  isStreaming,
  onClose,
}: ReasoningPartProps & { onClose: () => void; phaseKey?: number }) {
  const { t } = useTranslation();
  return (
    <MessagePart.Detail
      headerAction={<ReasoningCopyAction part={part} source={source} />}
      onClose={onClose}
      testID="reasoning-detail"
      title={t('chat.reasoningDetail.title')}
    >
      {source ? (
        <LocalReasoningContent
          key={`${source.sessionId}:${source.messageId}:${phaseKey ?? source.partId}`}
          isStreaming={isStreaming}
          source={source}
        />
      ) : (
        <ReasoningText isStreaming={isStreaming} text={part.text} />
      )}
    </MessagePart.Detail>
  );
}

export function ReasoningPart({ isStreaming, part, source, partId }: ReasoningPartProps) {
  const { t } = useTranslation();
  const openDetail = use(ReasoningDetailContext);
  const handleDisclosureToggle = useMessageListDisclosureToggle();
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const isThinking = isStreaming && part.state === 'streaming';
  const statusText = t(
    isThinking ? 'chat.reasoningStatus.thinking' : 'chat.reasoningStatus.thought',
  );

  // Local lists omit text; keep completed phases reachable through their content marker.
  if (!part.text && !isThinking && !readCherryMeta(part)?.hasText) {
    return null;
  }

  const showDetail = () => {
    if (openDetail && partId) openDetail(partId);
    else setIsDetailOpen(true);
  };

  return (
    <>
      <MessagePart.ToolGroup
        onDisclosureToggle={handleDisclosureToggle}
        state={isThinking ? 'running' : 'complete'}
        testID="reasoning"
        title={statusText}
      >
        <BackgroundPressArea onPress={showDetail} testID="reasoning-preview">
          <ContentStack
            accessible
            accessibilityActions={[{ name: 'activate' }]}
            accessibilityLabel={t('chat.reasoningDetail.open')}
            accessibilityRole="button"
            onAccessibilityAction={({ nativeEvent }) => {
              if (nativeEvent.actionName === 'activate') showDetail();
            }}
          >
            {source ? (
              <LocalReasoningContent
                key={`${source.sessionId}:${source.messageId}:${source.partId}`}
                isStreaming={isThinking}
                source={source}
                variant="preview"
              />
            ) : (
              <ReasoningText isStreaming={isThinking} text={part.text} variant="preview" />
            )}
          </ContentStack>
        </BackgroundPressArea>
      </MessagePart.ToolGroup>
      {isDetailOpen ? (
        <ReasoningDetail
          part={part}
          source={source}
          isStreaming={isThinking}
          onClose={() => setIsDetailOpen(false)}
        />
      ) : null}
    </>
  );
}

function ReasoningCopyAction({ part, source }: Pick<ReasoningPartProps, 'part' | 'source'>) {
  const { t } = useTranslation();
  const agent = useBackendModule('agent');
  const copy = useCopyDetailText();
  const [isCopying, setIsCopying] = useState(false);
  const hasText = Boolean(part.text || (source && readCherryMeta(part)?.hasText));

  const handleCopy = async () => {
    setIsCopying(true);
    try {
      await copy(source ? async () => (await agent.readReasoning(source)).text : part.text);
    } finally {
      setIsCopying(false);
    }
  };

  return (
    <Button
      accessibilityLabel={t('chat.tool.copyFullText')}
      disabled={!hasText}
      icon={<Glyph icon={CopyIcon} size="inherit" tone="muted" />}
      loading={isCopying}
      onPress={() => void handleCopy()}
      size="sm"
      testID="reasoning-detail-copy"
      variant="ghost"
    />
  );
}

function reasoningQuery(
  agent: Pick<AgentProtocol, 'readReasoning'>,
  source: AgentReadReasoningInput,
  isStreaming: boolean,
) {
  return queryOptions({
    queryKey: [
      ...queryKeys.agentSessions.messages(source.sessionId),
      { reasoning: source.partId, messageId: source.messageId, isStreaming },
    ],
    queryFn: async ({ signal }) => {
      signal.throwIfAborted();
      const detail = await agent.readReasoning(source);
      signal.throwIfAborted();
      return detail;
    },
    networkMode: 'always',
    gcTime: 0,
    staleTime: 0,
    refetchInterval: isStreaming ? 1000 : false,
  });
}

/** Use the same source and refresh policy for visible, unfolded phases as the full sheet. */
export function useReasoningPreviews(
  messages: readonly MessageListItem[],
  visible: readonly string[],
) {
  const agent = useBackendModule('agent');
  const phases = visible.flatMap((id) => {
    const message = messages.find((item) => item.id === id);
    const sessionId = message?.agentSessionId;
    if (!message || message.role !== 'assistant' || !sessionId) return [];
    const parts = message.data.parts ?? [];
    const latest = message.status === 'pending' ? findLatestActivityPart(parts) : undefined;
    return parts.flatMap((part, index) => {
      if (part.type !== 'reasoning') return [];
      const isStreaming = part === latest && part.state === 'streaming';
      if (!isStreaming && !part.text && !readCherryMeta(part)?.hasText) return [];
      const source = { sessionId, messageId: id, partId: getMessagePartKey(message, part, index) };
      return [{ id, index, query: reasoningQuery(agent, source, isStreaming) }];
    });
  });
  return useQueries({
    queries: phases.map((phase) => phase.query),
    combine: (results) => {
      const rows: Record<string, Record<number, string>> = {};
      results.forEach(({ data, isError }, i) => {
        if (!data?.text || isError) return;
        const { id, index } = phases[i];
        const preview = data.text
          .slice(0, SHORT_SETTLED_PREVIEW_MAX_CHARS)
          .replace(/[\uD800-\uDBFF]$/, '');
        (rows[id] ??= {})[index] = data.text.length > preview.length ? preview + '…' : preview;
      });
      return rows;
    },
  });
}

/** Readers mount on demand; full text never joins observations or paged history. */
function LocalReasoningContent({
  isStreaming,
  source,
  variant = 'full',
}: {
  isStreaming: boolean;
  source: AgentReadReasoningInput;
  variant?: 'full' | 'preview';
}) {
  const { t } = useTranslation();
  const agent = useBackendModule('agent');
  const result = useQuery({
    ...reasoningQuery(agent, source, isStreaming),
    // The keyed content cannot retain another phase's text. Keep this phase visible on settlement.
    placeholderData: keepPreviousData,
  });

  return (
    <>
      {result.isError ? (
        <ContentState.Error
          title={t('chat.reasoningDetail.loadFailed')}
          primaryAction={{ children: t('common.retry'), onPress: () => void result.refetch() }}
        />
      ) : null}
      {result.data ? (
        <ReasoningText
          isStreaming={isStreaming && result.data.state === 'streaming'}
          text={result.data.text}
          variant={variant}
        />
      ) : !result.isError ? (
        <ContentState.Loading title={t('chat.reasoningDetail.loading')} />
      ) : null}
    </>
  );
}

function ReasoningText({
  text,
  isStreaming,
  variant = 'full',
}: {
  text: string;
  isStreaming: boolean;
  variant?: 'full' | 'preview';
}) {
  const { t } = useTranslation();
  if (!text) return <ContentState.Loading title={t('chat.reasoningStatus.thinking')} />;
  if (variant === 'full') return <MarkdownText isStreaming={isStreaming} markdown={text} />;

  if (
    !isStreaming &&
    text.length <= SHORT_SETTLED_PREVIEW_MAX_CHARS &&
    text.split(/\r\n|[\n\r\u2028\u2029]/u).length <= SHORT_SETTLED_PREVIEW_MAX_LINES
  ) {
    return (
      <MessagePart.SectionBody>
        <Typography.Body numberOfLines={SHORT_SETTLED_PREVIEW_MAX_LINES}>{text}</Typography.Body>
      </MessagePart.SectionBody>
    );
  }

  return <MessagePart.TextBody value={text} variant="preview" />;
}
