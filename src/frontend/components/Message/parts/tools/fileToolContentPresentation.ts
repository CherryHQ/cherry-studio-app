import type { AgentToolInputPreview } from '@/shared/contracts/agent';
import { builtInToolsWithPromptRole } from '@/shared/data/builtInTools/catalog';
import { filenameExtension } from '@/shared/data/types/file';

import { getBuiltInToolLookupName, isRecord, type ToolMessagePart } from './toolPartState';

/** Older transcripts have a status but no saved effect. */
export function fileSaveStatusKey(status: 'created' | 'edited', effect: unknown) {
  switch (effect) {
    case 'draft_updated':
      return 'chat.builtinTool.file.edited';
    case 'version_created':
      return 'chat.builtinTool.file.versionCreated';
    case 'copy_created':
      return 'chat.builtinTool.file.copyCreated';
    default:
      return status === 'created'
        ? 'chat.builtinTool.file.created'
        : 'chat.builtinTool.file.edited';
  }
}

/** Read only the failure shape emitted by managed file tools. */
export function getFileToolRejection(part: ToolMessagePart): string | null {
  if (part.state !== 'output-available') return null;
  const { output } = part;
  return isRecord(output) && output.status === 'error' && typeof output.message === 'string'
    ? output.message
    : null;
}

/** A file operation can return a recoverable error without failing the entire call. */
export function isFileOperationRejected(part: ToolMessagePart): boolean {
  if (part.toolRef?.source !== 'builtin' || part.state !== 'output-available') return false;
  const name = part.toolRef.capabilityId;
  if (
    name !== 'search_file_content' &&
    name !== 'library_read_file' &&
    name !== 'library_authorize_file' &&
    name !== 'create_workspace_folder' &&
    !builtInToolsWithPromptRole('fileWorkflow').has(name)
  )
    return false;
  return part.deferredToolResult
    ? isRecord(part.output) && part.output.status === 'error'
    : getFileToolRejection(part) !== null;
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
  const toolName = getBuiltInToolLookupName(part);
  if (toolName !== 'write_file' && toolName !== 'edit_file') return undefined;
  const input = isRecord(part.input) ? part.input : undefined;
  const output =
    part.state === 'output-available' && isRecord(part.output) ? part.output : undefined;
  const fullText = input?.[toolName === 'write_file' ? 'content' : 'new_string'];
  const isStreaming = part.state === 'input-streaming';
  const hasFullText = !isStreaming && typeof fullText === 'string';
  const preview = isStreaming ? (live ?? part.inputPreview) : (part.inputPreview ?? live);
  const savedName =
    (output?.status === 'created' || output?.status === 'edited') &&
    typeof output.filename === 'string'
      ? output.filename.trim()
      : undefined;
  // A batch has no top-level replacement. A deletion has an empty one.
  // Only a confirmed edit can supply the resulting text around the last change.
  const excerpt =
    toolName === 'edit_file' &&
    !fullText &&
    savedName &&
    output?.status === 'edited' &&
    typeof output.snippet === 'string' &&
    output.snippet &&
    typeof output.snippetStartLine === 'number' &&
    Number.isSafeInteger(output.snippetStartLine) &&
    output.snippetStartLine > 0
      ? { text: output.snippet, startLine: output.snippetStartLine }
      : undefined;
  const text = excerpt?.text ?? (hasFullText ? fullText : preview?.text);
  if (!text) return undefined;
  const name = savedName || (typeof input?.filename === 'string' ? input.filename : preview?.name);
  const extension = name ? filenameExtension(name) : undefined;
  return {
    text,
    truncated: excerpt ? true : hasFullText ? false : (preview?.truncated ?? false),
    excerptStartLine: excerpt?.startLine,
    isStreaming,
    name,
    isCode: !extension || !['md', 'markdown', 'txt', 'log', 'csv', 'tsv'].includes(extension),
  };
}
