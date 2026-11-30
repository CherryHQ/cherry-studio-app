import { normalizeMcpResult } from '@cherrystudio/universal/ai/tools/mcpResult';
import { useTranslation } from 'react-i18next';

import { MessageDetailText, MessageDetailValue } from '@/frontend/components/MessageDetail';
import {
  citableToolName,
  isCherryCitationOutput,
  unwrapCitationOutput,
} from '@/frontend/utils/messageCitations';
import { CODEX_COMMAND_TOOL_NAME, readCodexCommand } from '@/shared/utils/codexCommand';

import { parseWebSources } from '../webSource';
import { GenericToolContent } from './GenericToolPart';
import { McpOutputSection } from './McpToolPart';
import { isRecord } from './toolPartState';
import { WebSearchToolContent } from './WebSearchToolPart';

type ReadOnlyToolContentProps = {
  name: string;
  input?: unknown;
  output?: unknown;
  failed?: boolean;
};

/** Detached tool details without Apps linkage, local resource sources, or execution adapters. */
export function ReadOnlyToolContent({ name, input, output, failed }: ReadOnlyToolContentProps) {
  const { t } = useTranslation();
  const value = unwrapCitationOutput(output);
  if (name === CODEX_COMMAND_TOOL_NAME) {
    return <CodexCommandContent failed={failed} input={input} output={value} />;
  }
  const known = citableToolName(
    name,
    input,
    name === 'tool_call' || name === 'tool_invoke' || isCherryCitationOutput(output),
  );
  const isMcp =
    name.startsWith('mcp__') ||
    (isRecord(output) && isRecord(output.metadata) && output.metadata.type === 'mcp');
  const mcpValue = isMcp ? resolveMcpOutput(output, failed) : undefined;
  const hasStructuredMcp =
    isRecord(mcpValue) && (Array.isArray(mcpValue.content) || 'structuredContent' in mcpValue);
  const error =
    isMcp && hasStructuredMcp
      ? undefined
      : resolveToolError(value, failed, t('chat.tool.callError'));
  return (
    <>
      {error ? (
        <MessageDetailText tone="danger" title={t('chat.tool.error')} value={error} />
      ) : known === 'web_search' || known === 'web_fetch' ? (
        <WebSearchToolContent
          results={parseWebSources(value)}
          emptyText={t('chat.webSearch.noResults')}
        />
      ) : isMcp ? (
        <McpOutputSection normalized={normalizeMcpResult(mcpValue)} />
      ) : (
        <GenericToolContent output={value} />
      )}
      <MessageDetailValue title={t('chat.tool.arguments')} value={input} />
    </>
  );
}

function CodexCommandContent({ input, output, failed }: Omit<ReadOnlyToolContentProps, 'name'>) {
  const { t } = useTranslation();
  const result = failed ? readCodexCommandError(output) : output;
  const item = isRecord(result) && result.type === CODEX_COMMAND_TOOL_NAME ? result : undefined;
  const command = readCodexCommand(input) ?? readCodexCommand(item);
  const exitCode = typeof item?.exitCode === 'number' ? item.exitCode : undefined;
  const statusText =
    exitCode === undefined
      ? resolveToolError(result, failed, t('chat.tool.callError'))
      : t('ssh.command.exit', { code: exitCode });
  const outputText = item
    ? typeof item.aggregatedOutput === 'string'
      ? item.aggregatedOutput
      : ''
    : !failed && typeof result === 'string'
      ? result
      : undefined;

  return (
    <>
      <MessageDetailText
        title={t(failed ? 'chat.tool.error' : 'chat.tool.result')}
        tone={failed ? 'danger' : undefined}
        value={statusText}
      />
      {outputText !== undefined ? (
        <MessageDetailText
          title={t('chat.tool.output')}
          value={outputText || t('ssh.command.emptyOutput')}
          variant="code"
        />
      ) : output !== undefined && !item && !failed ? (
        <GenericToolContent output={output} />
      ) : null}
      {command !== undefined ? (
        <MessageDetailText
          language="bash"
          title={t('ssh.command.label')}
          value={command}
          variant="code"
        />
      ) : (
        <MessageDetailValue title={t('chat.tool.arguments')} value={input} />
      )}
    </>
  );
}

function readCodexCommandError(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  // Desktop sends failures as error text, which can contain the serialized Codex item.
  try {
    const result: unknown = JSON.parse(value);
    return isRecord(result) && result.type === CODEX_COMMAND_TOOL_NAME ? result : value;
  } catch {
    return value;
  }
}

function resolveMcpOutput(output: unknown, failed?: boolean): unknown {
  const base =
    isRecord(output) && 'value' in output && Array.isArray(output.artifacts)
      ? output.value
      : output;
  if (isRecord(base) && isRecord(base.metadata) && 'content' in base) {
    // Keep top-level MCP result envelopes intact so content blocks (images) and isError survive.
    if (Array.isArray(base.content)) return withMcpFailure(base, failed);
    if (typeof base.content === 'string' && (base.isError === true || failed)) {
      return { content: [{ type: 'text', text: base.content }], isError: true };
    }
    return withMcpFailure(unwrapCitationOutput(base), failed);
  }
  return withMcpFailure(unwrapCitationOutput(output), failed);
}

function withMcpFailure(result: unknown, failed?: boolean): unknown {
  if (
    !failed ||
    !isRecord(result) ||
    result.isError === true ||
    (!Array.isArray(result.content) && !('structuredContent' in result))
  ) {
    return result;
  }
  return { ...result, isError: true };
}

function resolveToolError(
  value: unknown,
  failed: boolean | undefined,
  fallback: string,
): string | undefined {
  if (isRecord(value) && value.status === 'error') {
    return typeof value.message === 'string' && value.message.trim() ? value.message : fallback;
  }
  if (!failed) return undefined;
  if (typeof value === 'string') return value.trim() || fallback;
  if (isRecord(value)) {
    if (typeof value.message === 'string' && value.message.trim()) return value.message;
    if (typeof value.error === 'string' && value.error.trim()) return value.error;
  }
  return fallback;
}
