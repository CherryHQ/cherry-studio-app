import { convertUint8ArrayToBase64 } from '@ai-sdk/provider-utils';

import {
  prepareFileAttachments,
  type PrepareFileAttachmentsInput,
} from '@/backend/services/file/attachments';
import type { FileAttachmentFact } from '@/shared/contracts/fileAttachment';
import { filenameExtension } from '@/shared/data/types/file';
import {
  MAX_DOCUMENT_ATTACHMENT_BYTES,
  MAX_TEXT_ATTACHMENT_BYTES,
} from '@/shared/utils/fileAttachmentPolicy';

import type {
  RuntimeDocumentAttachmentPart,
  RuntimeTextAttachmentPart,
  RuntimeTool,
} from '../runtime';

function fileReferenceText(file: FileAttachmentFact, tools: readonly RuntimeTool[] = []) {
  const available = (name: string) =>
    tools.some(
      ({ ref, approval }) =>
        ref.source === 'builtin' && ref.capabilityId === name && approval !== 'deny',
    );
  const note = `File reference only (${file.size} bytes). Contents were not sent.`;
  const ext = filenameExtension(file.name);
  if (ext === 'zip' || file.mediaType === 'application/zip')
    return available('read_archive') ? `${note} Use read_archive with the fileEntryId.` : note;
  if (
    ext === 'sqlite' ||
    ext === 'sqlite3' ||
    ['application/vnd.sqlite3', 'application/x-sqlite3'].includes(file.mediaType.toLowerCase())
  ) {
    if (!available('query_data')) return note;
    return file.size <= MAX_DOCUMENT_ATTACHMENT_BYTES
      ? `${note} For a standalone SQLite database use query_data with the fileEntryId and format="sqlite".`
      : `${note} This file exceeds the ${MAX_DOCUMENT_ATTACHMENT_BYTES / 1024 / 1024} MiB SQLite limit.`;
  }
  const table =
    ['csv', 'tsv', 'jsonl', 'ndjson'].includes(ext ?? '') ||
    ['text/csv', 'text/tab-separated-values', 'application/x-ndjson'].includes(file.mediaType);
  if (table && available('query_data'))
    return `${note} For table analysis use query_data with the fileEntryId.`;
  if (file.size <= MAX_TEXT_ATTACHMENT_BYTES && available('read_file'))
    return `${note} For UTF-8 text try read_file with the fileEntryId.`;
  return available('scan_text')
    ? `${note} For UTF-8 lines or case-sensitive literal search use scan_text with the fileEntryId.`
    : note;
}

/** Agent-only projection: generic file preparation never constructs trusted runtime envelopes. */
export async function resolveManagedContentAttachments(
  input: PrepareFileAttachmentsInput & {
    inlinePdfIds?: ReadonlySet<string>;
    tools?: readonly RuntimeTool[];
  },
): Promise<ReadonlyMap<string, RuntimeTextAttachmentPart | RuntimeDocumentAttachmentPart>> {
  // Direct images participate in shared admission/budgets even though the Host materializes them later.
  const prepared = await prepareFileAttachments(input);
  const result = new Map<string, RuntimeTextAttachmentPart | RuntimeDocumentAttachmentPart>();
  for (const [id, attachment] of prepared) {
    const { content, file, report } = attachment;
    const metadata = {
      fileEntryId: id,
      mediaType: file.mediaType,
      name: file.name,
      trust: 'untrusted-user-content' as const,
      attachmentReport: report,
    };
    if (report.mode === 'audio' || report.mode === 'reference') {
      result.set(id, {
        ...metadata,
        type: 'text-attachment',
        text:
          report.mode === 'audio'
            ? 'Audio recording attached as a file reference. Audio bytes have not been sent to the model. If transcribe_audio is available (load via tool_search if not offered), use it and then read_file to access the generated transcript. Otherwise ask the user to transcribe it from the audio file menu after configuring audio-file transcription in Voice settings.'
            : fileReferenceText(file, input.tools),
        truncated: false,
      });
      continue;
    }
    if (!content) continue;
    if (content.kind === 'text') {
      const inlinePdf = report.mode === 'provider-document' && input.inlinePdfIds?.has(id);
      result.set(id, {
        ...metadata,
        type: 'text-attachment',
        text: inlinePdf
          ? 'The PDF content is unavailable unless this request includes a native PDF input.'
          : content.text,
        ...(inlinePdf ? { inlinePdf: true } : {}),
        ...(file.revision !== undefined ? { revision: file.revision } : {}),
        truncated: report.sourceTruncated || report.requestTruncated,
      });
    } else {
      const { kind: _kind, assets, ...document } = content;
      const images = assets.map((asset) => {
        input.signal.throwIfAborted();
        const mediaType = asset.contentType!.toLowerCase();
        return {
          assetRef: asset.assetRef,
          mediaType,
          uri: `data:${mediaType};base64,${convertUint8ArrayToBase64(new Uint8Array(asset.bytes))}`,
        };
      });
      result.set(id, { ...metadata, ...document, type: 'document-attachment', images });
    }
  }
  input.signal.throwIfAborted();
  return result;
}
