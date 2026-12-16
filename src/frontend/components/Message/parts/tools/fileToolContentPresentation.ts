import type { AgentToolInputPreview } from '@/shared/contracts/agent';
import { filenameExtension } from '@/shared/data/types/file';

import { getToolName, isRecord, type ToolMessagePart } from './toolPartState';

/** Read only the failure shape emitted by managed file tools. */
export function getFileToolRejection(part: ToolMessagePart): string | null {
  if (part.state !== 'output-available') return null;
  const { output } = part;
  return isRecord(output) && output.status === 'error' && typeof output.message === 'string'
    ? output.message
    : null;
}

export function formatFileToolSize(size: number): string {
  if (size < 1000) return `${Math.round(size)} B`;
  if (size < 1_000_000) return `${formatDecimal(size / 1000)} KB`;
  return `${formatDecimal(size / 1_000_000)} MB`;
}

function formatDecimal(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function getFileToolContent(part: ToolMessagePart, live?: AgentToolInputPreview) {
  const toolName = getToolName(part);
  if (toolName !== 'write_file' && toolName !== 'edit_file') return undefined;
  const input = isRecord(part.input) ? part.input : undefined;
  const output = isRecord(part.output) ? part.output : undefined;
  const fullText = input?.[toolName === 'write_file' ? 'content' : 'new_string'];
  const isStreaming = part.state === 'input-streaming';
  const hasFullText = !isStreaming && typeof fullText === 'string';
  const preview = isStreaming ? (live ?? part.inputPreview) : (part.inputPreview ?? live);
  const text = hasFullText ? fullText : preview?.text;
  if (!text) return undefined;
  const name =
    typeof input?.filename === 'string'
      ? input.filename
      : typeof output?.filename === 'string'
        ? output.filename
        : preview?.name;
  const extension = name ? filenameExtension(name) : undefined;
  return {
    text,
    truncated: hasFullText ? false : (preview?.truncated ?? false),
    isStreaming,
    name,
    isCode: !extension || !['md', 'markdown', 'txt', 'log', 'csv', 'tsv'].includes(extension),
  };
}
