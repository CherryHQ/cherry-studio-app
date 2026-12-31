import {
  hasMessagePartValue,
  InteractionCard,
  MessagePart,
  Typography,
} from '@cherrystudio/ui/components';

import { ApplicationToolDetails } from '@/frontend/components/ApplicationToolDetails';
import { MessageDetailText, MessageDetailValue } from '@/frontend/components/MessageDetail';
import { useI18n, type Translate, type TextKey } from '@/frontend/i18n';
import { isApplicationTool } from '@/frontend/utils/applicationToolPresentation';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import {
  applicationError,
  applicationResultRows,
  applicationToolSummary,
} from '../applicationToolSummary';
import { getBuiltInToolDisplay } from '../builtInTool/builtInToolDisplay';
import { DeferredToolOutputBoundary } from '../DeferredToolOutputBoundary';
import { isFileOperationRejected } from '../fileToolContentPresentation';
import {
  getBuiltInToolLookupName,
  getToolDisplayState,
  getToolName,
  getToolStatusTone,
  isRecord,
  type ToolMessagePart,
  type ToolPartDetailProps,
} from '../toolPartState';
import { ToolProgress } from '../ToolProgress';
import { textToolResultContent, type ToolResultContent } from '../toolResultContent';
import { ToolResultContentRenderer } from '../ToolResultContentRenderer';

type GenericToolPartProps = ToolPartDetailProps & {
  /** Tool-specific live status, such as scan recognition progress. */
  runningStatusText?: string;
};

export function GenericToolPart({ runningStatusText, ...detailProps }: GenericToolPartProps) {
  const { part } = detailProps;
  const { t } = useI18n();
  const builtInName = getBuiltInToolLookupName(part);
  const toolDisplay = builtInName ? getBuiltInToolDisplay(builtInName) : undefined;
  const title = getToolLabel(part, toolDisplay?.titleKey, t);
  // The app closed this call out when the turn ended; that is not a tool failure.
  const isSettledByApp = readCherryMeta(part)?.settledByApp === true;
  const application =
    part.toolRef?.source === 'builtin' && isApplicationTool(part.toolRef.capabilityId);
  const isError = part.state === 'output-error' || isFileOperationRejected(part);
  const statusText = isSettledByApp
    ? t('chat.tool.unfinished')
    : isError
      ? t('chat.tool.callError')
      : application && part.state === 'output-denied'
        ? t('chat.application.notRun')
        : (runningStatusText ?? getToolStatusText(part, t));

  return (
    <MessagePart.Tool
      state={getToolDisplayState(part)}
      statusText={statusText}
      statusTone={isSettledByApp ? 'warning' : getToolStatusTone(part, isError)}
      testID="tool-part"
      title={title}
      titleAnimation={
        part.state === 'input-streaming' && builtInName === 'edit_file' ? 'none' : 'shimmer'
      }
    >
      {part.progress ? <ToolProgress progress={part.progress} /> : null}
      <DeferredToolOutputBoundary {...detailProps}>
        {(resolvedPart) =>
          resolvedPart.state === 'output-available' ? (
            application ? (
              <ApplicationResult part={resolvedPart} />
            ) : (
              <GenericToolContent output={resolvedPart.output} />
            )
          ) : null
        }
      </DeferredToolOutputBoundary>
      {part.state === 'output-error' && isSettledByApp ? (
        <Typography.Description selectable>
          {t('chat.tool.unfinishedDetail')}
        </Typography.Description>
      ) : null}
      {part.state === 'output-error' && !isSettledByApp ? (
        <MessageDetailText
          tone="danger"
          title={t('chat.tool.error')}
          value={applicationError(part, t) ?? (part.errorText || t('chat.tool.callError'))}
        />
      ) : null}
      {!application && shouldShowNoDetails(part) ? (
        <Typography.Description selectable>{t('chat.tool.noOutput')}</Typography.Description>
      ) : null}
      {!application ? (
        <MessageDetailValue title={t('chat.tool.arguments')} value={part.input} />
      ) : null}
    </MessagePart.Tool>
  );
}

function ApplicationResult({ part }: { part: ToolMessagePart }) {
  const { t, format } = useI18n();
  if (part.state !== 'output-available' || part.toolRef?.source !== 'builtin') return null;
  const name = part.toolRef.capabilityId;
  const result = isRecord(part.output) ? part.output : undefined;
  const rows = result ? applicationResultRows(name, result, t, format) : [];
  const summary = applicationToolSummary(part, t, format);
  const hasBreakdown =
    name === 'usage_summary' && (result?.ranking || result?.rankings_by_currency || result?.trend);
  const details =
    !!hasBreakdown || name === 'session_list' || name === 'session_rename' || name === 'agent_get';
  const note =
    name === 'service_connect' && result?.status === 'not_connected'
      ? t('chat.connection.failed')
      : name === 'service_connect' && result?.credential_verified === false
        ? t('chat.connection.localCatalog')
        : undefined;
  return (
    <>
      {rows.length ? (
        <ApplicationToolDetails rows={rows} />
      ) : summary ? (
        <Typography.Body selectable>{summary}</Typography.Body>
      ) : null}
      {note ? <Typography.Description>{note}</Typography.Description> : null}
      {!rows.length && !summary && !note ? (
        <Typography.Description>{t('chat.tool.noOutput')}</Typography.Description>
      ) : null}
      {details ? (
        <InteractionCard.Details
          showLabel={t('chat.interaction.viewDetails')}
          hideLabel={t('chat.interaction.collapse')}
        >
          <GenericToolContent output={part.output} />
          <MessageDetailValue title={t('chat.tool.arguments')} value={part.input} />
        </InteractionCard.Details>
      ) : null}
    </>
  );
}

export function GenericToolContent({ output }: { output: unknown }) {
  const { t } = useI18n();

  if (!hasMessagePartValue(output)) {
    return <Typography.Description selectable>{t('chat.tool.noOutput')}</Typography.Description>;
  }

  return (
    <ToolResultContentRenderer
      title={t('chat.tool.output')}
      contents={[genericToolResultContent(output)]}
      imageAccessibilityLabel={t('chat.attachments.image')}
    />
  );
}

function genericToolResultContent(output: unknown): ToolResultContent {
  if (typeof output === 'string') {
    return textToolResultContent(output);
  }

  if (
    output === null ||
    typeof output === 'boolean' ||
    typeof output === 'number' ||
    typeof output === 'object'
  ) {
    return { kind: 'json', value: output };
  }

  return { content: String(output), kind: 'text' };
}

function getToolLabel(part: ToolMessagePart, builtInTitleKey: TextKey | undefined, t: Translate) {
  if (builtInTitleKey) {
    return t(builtInTitleKey);
  }

  const title = part.title?.trim();
  if (title) return title;

  return getToolName(part);
}

function getToolStatusText(part: ToolMessagePart, t: Translate) {
  if (part.state === 'input-streaming') {
    return t('chat.tool.preparingInput');
  }

  if (part.state === 'input-available') {
    return part.progress ? t('chat.tool.running') : t('chat.tool.inputReady');
  }

  if (part.state === 'approval-requested') {
    return t('chat.tool.approvalRequested');
  }

  if (part.state === 'approval-responded') {
    return part.approval.approved ? t('chat.tool.approved') : t('chat.tool.runDenied');
  }

  if (part.state === 'output-available') {
    return undefined;
  }

  return t('chat.tool.runDenied');
}

function shouldShowNoDetails(part: ToolMessagePart) {
  return (
    part.state !== 'output-error' &&
    part.state !== 'output-available' &&
    !hasMessagePartValue(part.input)
  );
}
