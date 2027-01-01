import { MessagePart, Typography } from '@cherrystudio/ui/components';

import { useI18n, type TextKey } from '@/frontend/i18n';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { getBrowserActionTitle } from '../toolActivityTitle';
import { isRecord, type ToolMessagePart } from '../toolPartState';

function outcomeKey(part: ToolMessagePart): TextKey | undefined {
  if (readCherryMeta(part)?.settledByApp) return 'chat.tool.unfinished';
  if (part.state === 'output-error') {
    return part.errorCode === 'browser_isolation_unavailable'
      ? 'browser.result.isolationUnavailable'
      : 'chat.tool.callError';
  }
  if (part.state === 'output-denied' || part.state === 'approval-responded')
    return 'chat.tool.runDenied';
  if (part.state !== 'output-available' || !isRecord(part.output)) return;
  if (part.output.status === 'error') {
    const errorCode = isRecord(part.output.error) ? part.output.error.code : undefined;
    return errorCode === 'browser_isolation_unavailable'
      ? 'browser.result.isolationUnavailable'
      : 'chat.tool.callError';
  }
  if (part.output.status === 'stale') return 'browser.result.stale';
  if (part.output.status === 'unavailable') return 'browser.result.unavailable';
  switch (part.output.outcome) {
    case 'returned':
      return 'browser.result.returned';
    case 'unchanged':
      return 'browser.result.unchanged';
    case 'changed':
      return 'browser.result.changed';
    case 'boundary':
      return 'browser.result.boundary';
    case 'moved':
      return 'browser.result.moved';
    case 'pending':
      return 'browser.result.pending';
    case 'timeout':
      return 'browser.result.timeout';
    case 'found':
      return 'browser.result.found';
    case 'notFound':
      return 'browser.result.notFound';
    default:
      return part.output.status === 'page' || part.output.status === 'captured'
        ? 'common.done'
        : undefined;
  }
}

/** Only display known action and result codes. Never expand inputs, page data or screenshots. */
export function BrowserToolPart({ part }: { part: ToolMessagePart }) {
  const { t } = useI18n();
  const outcome = outcomeKey(part);
  const title = getBrowserActionTitle(part, t);
  return (
    <MessagePart.Status testID="browser-receipt">
      <Typography.Description>
        {[title, outcome && t(outcome)].filter(Boolean).join(' · ')}
      </Typography.Description>
    </MessagePart.Status>
  );
}
