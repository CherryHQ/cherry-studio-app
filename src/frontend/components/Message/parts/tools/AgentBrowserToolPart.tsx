import type {
  AgentBrowserHandoffReason,
  BrowserHandoffDescriptor,
  SiteId,
} from '@cherrystudio/agent-browser';
import ExternalLinkIcon from '@cherrystudio/app-icons/icons/external-link';
import ShieldIcon from '@cherrystudio/app-icons/icons/shield';
import { Badge, Button, MessagePart, NoticeLine, Typography } from '@cherrystudio/ui/components';
import { triggerHaptic } from '@cherrystudio/ui/haptics';
import { CardContainer, ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { BUILT_IN_TOOL_TITLE_KEYS } from '@/shared/data/types/builtInToolTitles';

import {
  getToolDisplayState,
  getToolName,
  getToolStatusTone,
  isRecord,
  type ToolMessagePart,
} from './toolPartState';

const AGENT_BROWSER_TOOL_NAMES = new Set([
  'social_search',
  'social_read_post',
  'social_trending',
  'social_prepare_publish',
  'browser_open_for_login',
]);

export function isAgentBrowserToolPart(part: ToolMessagePart): boolean {
  return AGENT_BROWSER_TOOL_NAMES.has(getToolName(part));
}

function parseHandoff(value: unknown): BrowserHandoffDescriptor | null {
  if (!isRecord(value)) return null;
  const reason = value.reason;
  const url = value.url;
  const message = value.message;
  if (
    typeof url !== 'string' ||
    !url ||
    typeof message !== 'string' ||
    (reason !== 'login_required' &&
      reason !== 'captcha_required' &&
      reason !== 'risk_control_blocked' &&
      reason !== 'publish_confirmation')
  ) {
    return null;
  }
  return {
    reason: reason as AgentBrowserHandoffReason,
    ...(typeof value.siteId === 'string' ? { siteId: value.siteId as SiteId } : {}),
    url,
    ...(typeof value.title === 'string' ? { title: value.title } : {}),
    message,
    requiresUserTakeover: true,
  };
}

export function extractBrowserHandoffs(output: unknown): BrowserHandoffDescriptor[] {
  if (!isRecord(output)) return [];
  const list: BrowserHandoffDescriptor[] = [];
  const single = parseHandoff(output.handoff);
  if (single) list.push(single);
  if (Array.isArray(output.handoffs)) {
    for (const item of output.handoffs) {
      const parsed = parseHandoff(item);
      if (parsed) list.push(parsed);
    }
  }
  return list;
}

/**
 * Interactive handoff card rendered inside chat transcripts whenever a social tool or 3-tier
 * `web_fetch` encounters a login wall, CAPTCHA, risk-control gate, or pre-publish draft review.
 */
export function BrowserHandoffCard({ handoff }: { handoff: BrowserHandoffDescriptor }) {
  const { t } = useTranslation();
  const agentBrowser = useBackendModule('agentBrowser');

  const isPublish = handoff.reason === 'publish_confirmation';
  const badgeLabel = isPublish
    ? t('browser.handoff.badge.publish')
    : handoff.reason === 'captcha_required'
      ? t('browser.handoff.badge.captcha')
      : handoff.reason === 'risk_control_blocked'
        ? t('browser.handoff.badge.risk')
        : t('browser.handoff.badge.login');

  const handleOpen = useCallback(() => {
    triggerHaptic('light');
    agentBrowser.openForLogin({
      site: handoff.siteId,
      url: handoff.url,
      reason: handoff.reason,
      title: handoff.title,
      message: handoff.message,
    });
  }, [agentBrowser, handoff]);

  return (
    <CardContainer bordered padding="sm" testID="browser-handoff-card">
      <ContentStack gap="compact">
        <Inline gap="compact" justify="between" wrap>
          <Badge accessible icon={ShieldIcon} label={badgeLabel} tone="warning" />
          <Typography.Caption fit="remaining" numberOfLines={1} tone="subtle">
            {handoff.url}
          </Typography.Caption>
        </Inline>
        <NoticeLine tone={isPublish ? 'warning' : 'info'} text={handoff.message} />
        <Button
          icon={<ExternalLinkIcon />}
          onPress={handleOpen}
          size="sm"
          variant={isPublish ? 'default' : 'secondary'}
          testID="browser-handoff-open-button"
        >
          {isPublish ? t('browser.handoff.reviewAndPublish') : t('browser.handoff.openBrowser')}
        </Button>
      </ContentStack>
    </CardContainer>
  );
}

export function AgentBrowserToolPart({ part }: { part: ToolMessagePart }) {
  const { t } = useTranslation();
  const toolName = getToolName(part);
  const titleKey =
    BUILT_IN_TOOL_TITLE_KEYS[toolName as keyof typeof BUILT_IN_TOOL_TITLE_KEYS] ?? 'browser.title';
  const title = t(titleKey);
  const output = part.state === 'output-available' ? part.output : undefined;
  const outputRecord = isRecord(output) ? output : undefined;
  const handoffs = extractBrowserHandoffs(output);
  const isError = part.state === 'output-error' || outputRecord?.status === 'error';

  const statusText =
    outputRecord?.status === 'awaiting_user_publish_confirmation'
      ? t('browser.handoff.badge.publish')
      : outputRecord?.status === 'takeover_required' || outputRecord?.status === 'takeover_opened'
        ? t('browser.handoff.badge.login')
        : isError
          ? t('chat.tool.callError')
          : Array.isArray(outputRecord?.items)
            ? t('chat.webSearch.resultCount', { count: outputRecord.items.length })
            : undefined;

  return (
    <ContentStack gap="compact" size="fullWidth" testID="agent-browser-tool-part">
      <MessagePart.Tool
        detailTitle={title}
        state={getToolDisplayState(part)}
        statusText={statusText}
        statusTone={getToolStatusTone(part, isError)}
        title={title}
      >
        {outputRecord && typeof outputRecord.message === 'string' ? (
          <Typography.Description selectable>{outputRecord.message}</Typography.Description>
        ) : null}
      </MessagePart.Tool>
      {handoffs.map((handoff) => (
        <BrowserHandoffCard key={`${handoff.reason}-${handoff.url}`} handoff={handoff} />
      ))}
    </ContentStack>
  );
}
