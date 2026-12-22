import { formatMessagePartValue, MessagePart } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { MessageDetailText } from '@/frontend/components/MessageDetail';
import type { AgentToolProgress } from '@/shared/contracts/agent';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { DeferredToolOutputBoundary } from './DeferredToolOutputBoundary';
import { GenericToolPart } from './GenericToolPart';
import {
  getToolDisplayState,
  getToolName,
  isRecord,
  type ToolMessagePart,
  type ToolPartDetailProps,
} from './toolPartState';
import { ToolProgress } from './ToolProgress';

/** Pi's Code Mode, which executes the JavaScript capability and may call the Agent's tools. */
const CODE_MODE_TOOL_NAME = 'codemode';

/**
 * A finished run shows the code as code rather than as an escaped argument
 * string, beside its result or error, the tool calls it made and any console
 * output. Output over the model's budget arrives as one cut text, shown in
 * place of both; its full text is read through the returned working-cache reference.
 */
export function RunJsToolPart(detailProps: ToolPartDetailProps) {
  const { part } = detailProps;
  const { t } = useTranslation();
  const status = getRunStatus(part);

  if (status === null) {
    const runningStatusText =
      part.state === 'input-streaming'
        ? t('chat.tool.preparingScript')
        : part.executionState === 'pending'
          ? t('chat.tool.inputReady')
          : getToolDisplayState(part) === 'running'
            ? t('chat.tool.running')
            : undefined;
    return <GenericToolPart {...detailProps} runningStatusText={runningStatusText} />;
  }

  return (
    <MessagePart.Tool
      state="complete"
      statusText={status === 'error' ? t('chat.tool.callError') : undefined}
      statusTone={status === 'error' ? 'danger' : 'default'}
      testID="run-js-tool-part"
      title={t('chat.builtinTool.code.runJs')}
    >
      <DeferredToolOutputBoundary {...detailProps}>
        {(resolvedPart) => <RunJsToolContent part={resolvedPart} />}
      </DeferredToolOutputBoundary>
    </MessagePart.Tool>
  );
}

function getRunStatus(part: ToolMessagePart) {
  // capabilityId (`run_js`) selects RunJsToolPart, while runtime toolName (`codemode`)
  // selects the Code Mode result envelope protocol.
  if (getToolName(part) === CODE_MODE_TOOL_NAME) {
    if (part.state === 'output-error')
      return part.errorText && readCherryMeta(part)?.settledByApp !== true ? 'error' : null;
    return part.state === 'output-available' &&
      isRecord(part.output) &&
      (part.deferredToolResult
        ? part.output.hasScriptOutput === true
        : typeof part.output.output === 'string')
      ? 'ok'
      : null;
  }
  if (part.state !== 'output-available' || !isRecord(part.output)) return null;
  if (part.output.status === 'ok') return 'ok';
  return part.output.status === 'error' &&
    (part.deferredToolResult
      ? part.output.hasErrorMessage === true
      : typeof part.output.message === 'string')
    ? 'error'
    : null;
}

function RunJsToolContent({ part }: { part: ToolMessagePart }) {
  const { t } = useTranslation();
  const run =
    getToolName(part) === CODE_MODE_TOOL_NAME
      ? parseScript(part)
      : part.state === 'output-available'
        ? parseRun(part.output)
        : null;
  if (!run) return null;
  const code = isRecord(part.input) && typeof part.input.code === 'string' ? part.input.code : '';

  return (
    <>
      {run.status === 'error' ? (
        <MessageDetailText tone="danger" title={t('chat.tool.error')} value={run.message} />
      ) : null}
      {run.status === 'ok' && run.result !== null ? (
        <MessageDetailText title={t('chat.tool.result')} value={run.result} variant="code" />
      ) : null}
      {run.calls?.length ? <ToolProgress progress={{ calls: run.calls }} /> : null}
      {code ? (
        <MessageDetailText
          title={t('chat.tool.code')}
          value={code}
          variant="code"
          language="javascript"
        />
      ) : null}
      {run.logs ? (
        <MessageDetailText title={t('chat.tool.logs')} value={run.logs} variant="code" />
      ) : null}
    </>
  );
}

type Run = { logs: string; calls?: AgentToolProgress['calls'] } & (
  | { status: 'ok'; result: string | null }
  | { status: 'error'; message: string }
);

/** Code Mode returns one text for the model; a failed script is a tool error carrying that text. */
function parseScript(part: ToolMessagePart): Run | null {
  if (part.state === 'output-error') {
    if (!part.errorText || readCherryMeta(part)?.settledByApp === true) return null;
    const output: unknown = part.output;
    const calls = isRecord(output) ? parseScriptCalls(output.details) : [];
    return {
      status: 'error',
      message: part.errorText,
      logs: '',
      ...(calls.length ? { calls } : {}),
    };
  }
  if (
    part.state !== 'output-available' ||
    !isRecord(part.output) ||
    typeof part.output.output !== 'string'
  )
    return null;
  return {
    status: 'ok',
    result: part.output.output,
    logs: '',
    calls: parseScriptCalls(part.output.details),
  };
}

function parseScriptCalls(details: unknown): AgentToolProgress['calls'] {
  return (isRecord(details) && Array.isArray(details.calls) ? details.calls : []).flatMap(
    (call: unknown) => {
      if (!isRecord(call) || typeof call.name !== 'string' || typeof call.args !== 'string')
        return [];
      const subject = formatCallSubject(call.subject);
      return [
        {
          id: String(call.id),
          name: call.name,
          ...(typeof call.title === 'string' ? { title: call.title } : {}),
          ...(subject ? { subject } : {}),
          args: call.args,
          // A call still running when its script ended was cancelled.
          status:
            call.status === 'ok' || call.status === 'error'
              ? call.status
              : ('interrupted' as const),
        },
      ];
    },
  );
}

const CALL_SUBJECT_KEYS = [
  'path',
  'file_path',
  'filePath',
  'artifact',
  'filename',
  'fileName',
  'name',
  'title',
  'url',
  'query',
  'file_entry_id',
  'fileEntryId',
] as const;

function truncateSubjectDisplay(value: string, maxUnits: number): string {
  if (value.length <= maxUnits) return value;
  let end = maxUnits;
  const code = value.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return value.slice(0, end);
}

function formatCallSubject(subject: unknown): string | undefined {
  if (!isRecord(subject)) return undefined;
  for (const key of CALL_SUBJECT_KEYS) {
    const value = subject[key];
    if (typeof value === 'string' && value.trim()) return truncateSubjectDisplay(value.trim(), 255);
  }
  for (const value of Object.values(subject)) {
    if (typeof value === 'string' && value.trim()) return truncateSubjectDisplay(value.trim(), 255);
  }
  return undefined;
}

function parseRun(output: unknown): Run | null {
  if (!isRecord(output)) return null;
  const cut = typeof output.output === 'string' ? output.output : null;
  const logs = typeof output.logs === 'string' ? output.logs : '';
  if (output.status === 'ok') {
    if (cut !== null) return { status: 'ok', result: cut, logs: '' };
    return {
      status: 'ok',
      result:
        'result' in output ? formatMessagePartValue(output.result, Number.POSITIVE_INFINITY) : null,
      logs,
    };
  }
  if (output.status === 'error' && typeof output.message === 'string') {
    return { status: 'error', message: output.message, logs: cut ?? logs };
  }
  return null;
}
