import { MessagePart, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { MessageDetailText } from '@/frontend/components/MessageDetail';
import type { CherryMessagePart } from '@/shared/data/types/message';

import { countWebSources, enrichWebSources, parseWebSources } from '../webSource';
import { WebSourceCard } from '../WebSourceCard';
import { BrowserHandoffCard, extractBrowserHandoffs } from './AgentBrowserToolPart';
import { type MessageWebSearchStore, useMessageWebSearchSnapshot } from './MessageWebSearchContext';
import { getToolName, getToolStatusTone, isRecord, type ToolMessagePart } from './toolPartState';

type WebSearchSource = {
  messageParts?: readonly CherryMessagePart[];
  store?: MessageWebSearchStore;
};

export function WebSearchToolPart({
  messageParts,
  part,
  store,
}: WebSearchSource & { part: ToolMessagePart }) {
  const { t } = useTranslation();
  const receipt =
    part.state === 'output-available' || part.state === 'output-error' ? part.output : undefined;
  const output = isRecord(receipt) && isRecord(receipt.details) ? receipt.details : receipt;
  const handoffs = useMemo(() => extractBrowserHandoffs(output), [output]);
  const resultCount = useMemo(() => countWebSources(output), [output]);
  const outputError =
    part.state === 'output-available' && isRecord(output) && output.status === 'error'
      ? typeof output.message === 'string'
        ? output.message
        : t('chat.tool.callError')
      : undefined;
  const statusText =
    outputError !== undefined || (part.state === 'output-error' && handoffs.length > 0)
      ? t('chat.tool.callError')
      : getWebSearchStatusText(part, resultCount, t);
  const isFetch = getToolName(part) === 'web_fetch';
  const actionTitle = t(isFetch ? 'chat.builtinTool.web.fetch' : 'chat.builtinTool.web.search');
  const detailTitle =
    resultCount > 0
      ? t(isFetch ? 'chat.webSearch.fetchDetailTitle' : 'chat.webSearch.detailTitle', {
          count: resultCount,
        })
      : actionTitle;
  const isSearching = part.state === 'input-streaming' || part.state === 'input-available';

  const toolNode = (
    <MessagePart.Tool
      detailTitle={detailTitle}
      detailVariant="source-list"
      state={isSearching ? 'running' : 'complete'}
      statusText={statusText}
      statusTone={getToolStatusTone(
        part,
        part.state === 'output-error' || outputError !== undefined,
      )}
      testID="web-search-tool-part"
      title={actionTitle}
    >
      <WebSearchToolDetail
        emptyText={statusText}
        error={outputError}
        messageParts={messageParts}
        output={output}
        store={store}
      />
    </MessagePart.Tool>
  );

  if (handoffs.length === 0) return toolNode;

  return (
    <ContentStack gap="compact" size="fullWidth">
      {toolNode}
      {handoffs.map((handoff) => (
        <BrowserHandoffCard key={`${handoff.reason}-${handoff.url}`} handoff={handoff} />
      ))}
    </ContentStack>
  );
}

function WebSearchToolDetail({
  output,
  error,
  emptyText,
  messageParts,
  store,
}: WebSearchSource & {
  output: unknown;
  error?: string;
  emptyText: string;
}) {
  const snapshot = useMessageWebSearchSnapshot(store);
  const parts = messageParts ?? snapshot;
  const rawResults = useMemo(() => parseWebSources(output), [output]);
  const results = useMemo(
    () => (parts && rawResults.length ? enrichWebSources(rawResults, parts) : rawResults),
    [rawResults, parts],
  );
  return <WebSearchToolContent results={results} error={error} emptyText={emptyText} />;
}

/** Shared source cards; resource loading and the tool header belong to the caller. */
export function WebSearchToolContent({
  results,
  error,
  emptyText,
}: {
  results: ReturnType<typeof parseWebSources>;
  error?: string;
  emptyText: string;
}) {
  const { t } = useTranslation();
  return error !== undefined ? (
    <MessageDetailText tone="danger" title={t('chat.tool.error')} value={error} />
  ) : results.length === 0 ? (
    <Typography.Description selectable>{emptyText}</Typography.Description>
  ) : (
    results.map((result) => <WebSourceCard key={`${result.id}-${result.url}`} source={result} />)
  );
}

function getWebSearchStatusText(
  part: ToolMessagePart,
  resultCount: number,
  t: ReturnType<typeof useTranslation>['t'],
) {
  if (part.state === 'output-available') {
    return resultCount === 0
      ? t('chat.webSearch.noResults')
      : t('chat.webSearch.resultCount', { count: resultCount });
  }

  if (part.state === 'output-error') {
    return part.errorText;
  }

  if (part.state === 'output-denied') {
    return t('chat.webSearch.denied');
  }

  if (part.state === 'approval-requested') {
    return t('chat.webSearch.approvalRequested');
  }

  if (part.state === 'approval-responded') {
    return part.approval.approved ? t('chat.webSearch.approved') : t('chat.webSearch.denied');
  }

  return t(
    getToolName(part) === 'web_fetch' ? 'chat.webSearch.fetching' : 'chat.webSearch.searching',
  );
}
