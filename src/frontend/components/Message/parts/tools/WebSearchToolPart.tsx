import { MessagePart } from '@cherrystudio/ui/components';
import { use, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';

import { MessageDetailText } from '@/frontend/components/MessageDetail';

import { countWebSources, enrichWebSources, parseWebSources } from '../webSource';
import { WebSourceCard } from '../WebSourceCard';
import { MessageWebSearchContext } from './MessageWebSearchContext';
import { getToolName, getToolStatusTone, isRecord, type ToolMessagePart } from './toolPartState';

export function WebSearchToolPart({ part }: { part: ToolMessagePart }) {
  const { t } = useTranslation();
  const output = part.state === 'output-available' ? part.output : undefined;
  const resultCount = useMemo(() => countWebSources(output), [output]);
  const outputError =
    part.state === 'output-available' && isRecord(part.output) && part.output.status === 'error'
      ? typeof part.output.message === 'string'
        ? part.output.message
        : t('chat.tool.callError')
      : undefined;
  const statusText =
    outputError !== undefined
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

  return (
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
      <WebSearchToolDetail output={output} error={outputError} emptyText={statusText} />
    </MessagePart.Tool>
  );
}

function WebSearchToolDetail({
  output,
  error,
  emptyText,
}: {
  output: unknown;
  error?: string;
  emptyText: string;
}) {
  const messageParts = use(MessageWebSearchContext);
  const rawResults = useMemo(() => parseWebSources(output), [output]);
  const results = useMemo(
    () =>
      messageParts && rawResults.length ? enrichWebSources(rawResults, messageParts) : rawResults,
    [rawResults, messageParts],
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
    <Text className="text-muted-foreground text-sm" selectable>
      {emptyText}
    </Text>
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
