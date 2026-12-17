import { useTranslation } from 'react-i18next';

import { MessageDetailText, MessageDetailValue } from '@/frontend/components/MessageDetail';
import {
  citableToolName,
  isCherryCitationOutput,
  unwrapCitationOutput,
} from '@/frontend/utils/messageCitations';
import {
  getCommandLanguage,
  isCommandToolName,
  parseCommandOutput,
  readCommandInput,
} from '@/shared/utils/commandTool';

import { parseWebSources } from '../webSource';
import { CommandToolContent } from './CommandToolContent';
import { GenericToolContent } from './GenericToolPart';
import { normalizeMcpResult } from './mcpResult';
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
  const fileDiff = parseFileDiffOutput(value);
  if (fileDiff) {
    const diffSummary = `${fileDiff.path} (+${fileDiff.additions} / -${fileDiff.deletions})`;
    return (
      <>
        <MessageDetailText
          language="diff"
          title={diffSummary}
          value={fileDiff.unifiedDiff}
          variant="code"
        />
        {fileDiff.rawOutput !== undefined ? (
          <GenericToolContent output={fileDiff.rawOutput} />
        ) : null}
      </>
    );
  }
  if (isCommandToolName(name)) {
    const parsed = parseCommandOutput(value, failed);
    const command = readCommandInput(input) ?? parsed.command;
    const toolError = parsed.isStructured
      ? undefined
      : resolveToolError(value, failed, t('chat.tool.callError'));
    const isFailure =
      Boolean(failed) ||
      (parsed.exitCode !== undefined && parsed.exitCode !== 0) ||
      toolError !== undefined;
    const statusText =
      parsed.exitCode !== undefined
        ? t('ssh.command.exit', { code: parsed.exitCode })
        : parsed.isStructured
          ? isFailure
            ? (parsed.errorText ?? t('chat.tool.callError'))
            : undefined
          : toolError;
    return (
      <CommandToolContent
        command={command}
        failed={isFailure}
        fallbackOutput={!parsed.isStructured && !isFailure ? value : undefined}
        input={input}
        language={getCommandLanguage(name)}
        outputText={parsed.outputText}
        statusText={statusText}
      />
    );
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

type ParsedFileDiffOutput = {
  path: string;
  unifiedDiff: string;
  additions: number;
  deletions: number;
  rawOutput?: unknown;
};

function parseFileDiffOutput(value: unknown): ParsedFileDiffOutput | null {
  if (
    !isRecord(value) ||
    value.kind !== 'file-diff' ||
    typeof value.path !== 'string' ||
    typeof value.unifiedDiff !== 'string' ||
    !value.path.trim() ||
    !value.unifiedDiff.trim()
  ) {
    return null;
  }
  return {
    path: value.path.trim(),
    unifiedDiff: value.unifiedDiff,
    additions:
      typeof value.additions === 'number' && Number.isFinite(value.additions) ? value.additions : 0,
    deletions:
      typeof value.deletions === 'number' && Number.isFinite(value.deletions) ? value.deletions : 0,
    ...('rawOutput' in value ? { rawOutput: value.rawOutput } : {}),
  };
}
