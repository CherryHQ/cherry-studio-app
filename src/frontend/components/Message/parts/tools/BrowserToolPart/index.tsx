import { MessagePart, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';

import { useI18n } from '@/frontend/i18n';

import { GenericToolPart } from '../GenericToolPart';
import { getToolName, isRecord, type ToolPartDetailProps } from '../toolPartState';

/** A transcript receipt never reconnects to a live tab or renders website markup. */
export function BrowserToolPart(props: ToolPartDetailProps) {
  const { part } = props;
  const { t, format } = useI18n();
  if (part.state !== 'output-available' || !isRecord(part.output) || part.deferredToolResult)
    return <GenericToolPart {...props} />;
  const { site, title, tab, tabs, status } = part.output;
  if (typeof site !== 'string' || !site.startsWith('https://') || status === 'error')
    return <GenericToolPart {...props} />;
  const name = getToolName(part);
  const action = t(
    name === 'browser_open'
      ? 'browser.open'
      : name === 'browser_capture'
        ? 'browser.capture'
        : 'browser.use',
  );
  const host = site.slice('https://'.length);
  const position =
    typeof tab === 'number' && typeof tabs === 'number' && tabs > 1
      ? ` · ${format.number(tab)}/${format.number(tabs)}`
      : '';
  const purpose =
    isRecord(part.input) && typeof part.input.purpose === 'string' ? part.input.purpose : undefined;
  const incomplete = status === 'stale' || status === 'busy';
  return (
    <MessagePart.Tool
      state="complete"
      title={`${action} · ${host}`}
      detailTitle={action}
      statusText={incomplete ? t('chat.tool.unfinished') : undefined}
      statusTone={incomplete ? 'warning' : 'default'}
      testID="browser-tool-part"
    >
      <ContentStack gap="compact">
        <Typography.Body selectable emphasis="medium">
          {site + position}
        </Typography.Body>
        {typeof title === 'string' && title ? (
          <Typography.Body selectable>{title}</Typography.Body>
        ) : null}
        {purpose ? <Typography.Description selectable>{purpose}</Typography.Description> : null}
      </ContentStack>
    </MessagePart.Tool>
  );
}
