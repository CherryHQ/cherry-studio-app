/**
 * Turn-level attachment admission and materialization for the Mobile Agent
 * Host. This module owns the protocol-error projection of attachment
 * failures; the primitives under `../resources` stay protocol-free.
 */

import { isDeepseekDocument } from '@/backend/services/providers/deepseekFiles';
import {
  AgentProtocolError,
  AgentToolResultSchema,
  type AgentErrorView,
  type AgentInputPart,
  type AgentMessageView,
} from '@/shared/contracts/agent';
import {
  FileAttachmentError,
  type DocumentParserMode,
  type FileAttachmentIssue,
  type FileAttachmentTarget,
} from '@/shared/contracts/fileAttachment';
import type { AgentMode } from '@/shared/data/types/agent';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import { isAudioMediaType } from '@/shared/utils/audioFileTypes';
import {
  fileAttachmentMode,
  MAX_INLINE_PDF_BASE64_LENGTH,
  validateFileAttachments,
} from '@/shared/utils/fileAttachmentPolicy';
import { isAiSupportedImageMediaType } from '@/shared/utils/imageFileTypes';

import { resolveManagedContentAttachments } from '../resources/contentAttachments';
import type {
  ManagedFileFact,
  ManagedFileResolver,
  TurnResourceLedger,
} from '../resources/managedFileResolver';
import { raceAbort, unsupportedMediaNote } from '../runtime';
import type {
  AgentRuntime,
  RuntimeInputPart,
  RuntimeModelPreflight,
  RuntimeModel,
  RuntimeTool,
} from '../runtime';
import type { createReadFileContentReader } from '../tools/file/read';
import { collectNestedToolParents, type RuntimeAttachmentContents } from './turnRuntimeInput';

const NO_IMAGE_MEDIA_CAPABILITIES = { image: false, video: true, audio: true } as const;

function fail(
  code: AgentErrorView['code'],
  message: string,
  attachmentIssue?: FileAttachmentIssue,
): never {
  throw new AgentProtocolError({
    code,
    message,
    retryable: false,
    ...(attachmentIssue ? { attachmentIssue } : {}),
  });
}

export type ResolvedManagedInput = {
  availableFiles: ReadonlyMap<string, ManagedFileFact>;
  inputFiles: ReadonlyMap<string, ManagedFileFact>;
  parts: AgentInputPart[];
};

/**
 * Verifies every referenced managed file against the resolver and rewrites the
 * input parts to the canonical file facts. Arbitrary paths and mismatched
 * metadata fail closed before any durable row exists.
 */
export async function resolveManagedInput(
  files: ManagedFileResolver,
  parts: AgentInputPart[],
  history: AgentMessageView[],
  signal: AbortSignal,
): Promise<ResolvedManagedInput> {
  const fileEntryIds = parts.flatMap((part) => {
    if (part.type !== 'file') {
      return [];
    }
    const parsed = FileEntryIdSchema.safeParse(part.fileEntryId);
    if (!parsed.success) {
      fail('ATTACHMENT_UNAVAILABLE', 'An attached file is no longer available.', {
        code: 'unavailable',
      });
    }
    return [parsed.data];
  });

  const historicalFileEntryIds = history.flatMap((message) => {
    const nestedToolParents = collectNestedToolParents(message.parts);
    return message.parts.flatMap((part) => {
      if (part.type === 'dynamic-tool' && part.toolRef.source === 'mcp') {
        if (nestedToolParents.has(part.id)) return [];
        const result = AgentToolResultSchema.safeParse(part.output);
        if (!result.success) return [];
        // Only the explicit model channel admits tool images; arbitrary assistant artifacts do not.
        const artifacts = new Set(
          result.data.artifacts.flatMap((artifact) =>
            artifact.ref.kind === 'managed-file' ? [artifact.ref.fileEntryId] : [],
          ),
        );
        return (result.data.modelContent ?? []).flatMap((block) =>
          block.type === 'image' && artifacts.has(block.fileEntryId) ? [block.fileEntryId] : [],
        );
      }
      if (part.type !== 'file' || part.purpose !== 'input-attachment') {
        return [];
      }
      const parsed = FileEntryIdSchema.safeParse(part.fileEntryId);
      return parsed.success ? [parsed.data] : [];
    });
  });
  let availableFiles: Awaited<ReturnType<ManagedFileResolver['resolveAvailable']>> = new Map();
  if (fileEntryIds.length > 0 || historicalFileEntryIds.length > 0) {
    try {
      availableFiles = await raceAbort(
        files.resolveAvailable([...fileEntryIds, ...historicalFileEntryIds]),
        signal,
      );
    } catch {
      signal.throwIfAborted();
      fail('ATTACHMENT_UNAVAILABLE', 'An attached file could not be verified.', {
        code: 'unavailable',
      });
    }
  }

  const inputFiles = new Map(
    fileEntryIds.flatMap((fileEntryId) => {
      const fact = availableFiles.get(fileEntryId);
      return fact ? [[fileEntryId, fact] as const] : [];
    }),
  );

  const canonicalParts = parts.map((part): AgentInputPart => {
    if (part.type !== 'file') {
      return part;
    }
    const fact = inputFiles.get(part.fileEntryId);
    if (!fact) {
      fail('ATTACHMENT_UNAVAILABLE', 'An attached file is no longer available.', {
        code: 'unavailable',
      });
    }
    if (
      part.mediaType !== fact.mediaType ||
      (part.filename !== undefined && part.filename !== fact.name)
    ) {
      fail('ATTACHMENT_METADATA_MISMATCH', 'Attached file metadata could not be verified.', {
        code: 'metadata-mismatch',
        fileEntryId: fact.fileEntryId,
        name: fact.name,
      });
    }
    return {
      type: 'file',
      fileEntryId: fact.fileEntryId,
      mediaType: fact.mediaType,
      filename: fact.name,
    };
  });

  return { availableFiles, inputFiles, parts: canonicalParts };
}

function chatAttachmentTarget(model: RuntimeModelPreflight, mode: AgentMode): FileAttachmentTarget {
  return {
    purpose: 'chat',
    acceptsImages: model.inputModalities.includes('image'),
    canReferenceUnsupportedFiles: mode === 'standard',
    maxInputTokens: model.maxInputTokens,
  };
}

/**
 * Request-level attachment gate: runtime capability, media admissibility, and
 * image limits — all before any network call. A text-only model receives OCR
 * text for images instead; a current image without readable text fails later,
 * during content preparation, while a historical one is omitted.
 */
export function assertAttachmentRequestSupported(
  runtime: Pick<AgentRuntime, 'descriptor'>,
  input: AgentInputPart[],
  history: AgentMessageView[],
  resources: TurnResourceLedger,
  model: RuntimeModelPreflight,
  mode: AgentMode = 'standard',
): void {
  const target = chatAttachmentTarget(model, mode);
  const currentFiles = input.flatMap((part) => {
    if (part.type !== 'file') return [];
    const file = resources.inputFiles.get(part.fileEntryId);
    if (!file)
      fail('ATTACHMENT_UNAVAILABLE', 'An attached file is no longer available.', {
        code: 'unavailable',
      });
    if (mode === 'pure') {
      if (!isAiSupportedImageMediaType(file.mediaType)) {
        fail('CAPABILITY_UNSUPPORTED', 'Pure mode only supports image attachments.', {
          code: 'pure-images-only',
          fileEntryId: file.fileEntryId,
          name: file.name,
        });
      }
      if (!target.acceptsImages) {
        fail('CAPABILITY_UNSUPPORTED', 'The selected model does not support image attachments.', {
          code: 'model-unsupported',
          fileEntryId: file.fileEntryId,
          name: file.name,
        });
      }
    } else if (mode === 'minimal' && isAudioMediaType(file.mediaType)) {
      fail('CAPABILITY_UNSUPPORTED', 'Audio attachments require standard mode.', {
        code: 'audio-requires-standard',
        fileEntryId: file.fileEntryId,
        name: file.name,
      });
    }
    return [file];
  });
  const historicalFiles = history.flatMap((message) =>
    message.parts.flatMap((part) => {
      if (part.type !== 'file' || part.purpose !== 'input-attachment') return [];
      const file = resources.availableFiles.get(part.fileEntryId);
      return file && fileAttachmentMode(file, target) ? [file] : [];
    }),
  );
  if (
    currentFiles.length + historicalFiles.length > 0 &&
    !runtime.descriptor.capabilities.attachments
  ) {
    fail('CAPABILITY_UNSUPPORTED', 'The selected runtime does not support file attachments.', {
      code: 'runtime-unsupported',
    });
  }
  const historicalImages = target.acceptsImages
    ? historicalFiles.filter((file) => fileAttachmentMode(file) === 'image')
    : [];
  try {
    validateFileAttachments([...currentFiles, ...historicalImages], target);
  } catch (error) {
    if (error instanceof FileAttachmentError) failAttachment(error);
    throw error;
  }
}

function failAttachment(error: FileAttachmentError): never {
  const code = error.issue.code;
  fail(
    code === 'unavailable'
      ? 'ATTACHMENT_UNAVAILABLE'
      : code === 'document-empty' || code === 'image-ocr-empty'
        ? 'ATTACHMENT_NO_TEXT'
        : ['model-unsupported', 'runtime-unsupported', 'count', 'context'].includes(code)
          ? 'CAPABILITY_UNSUPPORTED'
          : 'ATTACHMENT_INVALID',
    error.message,
    error.issue,
  );
}

/** Projects shared text/document preparation failures to protocol errors. */
export async function resolveRuntimeContentAttachments(
  files: ManagedFileResolver,
  input: AgentInputPart[],
  history: AgentMessageView[],
  resources: TurnResourceLedger,
  signal: AbortSignal,
  model: RuntimeModelPreflight,
  documentParserMode: DocumentParserMode,
  selectedModel?: RuntimeModel,
  mode: AgentMode = 'standard',
  tools: readonly RuntimeTool[] = [],
  readContent?: ReturnType<typeof createReadFileContentReader>,
): Promise<RuntimeAttachmentContents> {
  if (mode === 'pure') {
    return new Map();
  }
  const providerDocuments =
    mode === 'standard' &&
    documentParserMode === 'deepseek' &&
    selectedModel?.providerId === 'deepseek' &&
    selectedModel?.modelId === 'deepseek-flash';
  const currentFileEntryIds = input.flatMap((part) =>
    part.type === 'file' ? [part.fileEntryId] : [],
  );
  const historicalFileEntryIds: string[] = [];
  for (let messageIndex = history.length - 1; messageIndex >= 0; messageIndex -= 1) {
    if (history[messageIndex]?.role !== 'user') continue;
    const parts = history[messageIndex]?.parts ?? [];
    for (let partIndex = parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = parts[partIndex];
      if (
        part?.type === 'file' &&
        part.purpose === 'input-attachment' &&
        (mode === 'standard' || !isAudioMediaType(part.mediaType))
      ) {
        historicalFileEntryIds.push(part.fileEntryId);
      }
    }
  }

  const inlinePdfIds = new Set<string>();
  if (mode === 'minimal' && model.supportsInlinePdf) {
    const occurrences = new Map<string, number>();
    for (const id of currentFileEntryIds) occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
    for (const id of historicalFileEntryIds) {
      if (!occurrences.has(id)) occurrences.set(id, 1);
    }
    let remaining = MAX_INLINE_PDF_BASE64_LENGTH;
    for (const [id, count] of occurrences) {
      const file = resources.availableFiles.get(id);
      if (file?.mediaType !== 'application/pdf' || file.size <= 0) continue;
      const length = Math.ceil(file.size / 3) * 4 * count;
      if (length <= remaining) {
        inlinePdfIds.add(id);
        remaining -= length;
      }
    }
  }

  try {
    return await resolveManagedContentAttachments({
      availableFiles: resources.availableFiles,
      currentFileEntryIds,
      historicalFileEntryIds,
      readBytes: (file, readSignal) => files.readAsBytes(file, readSignal),
      readDocumentText: (file, readSignal, mode) =>
        files.readDocumentText(file, readSignal, mode, readContent?.ocrEngine),
      readImageText: (file, readSignal) =>
        files.readImageText(file, readSignal, readContent?.ocrEngine),
      onContent: readContent?.remember,
      signal,
      documentParserMode,
      allowDeferredDocuments: mode === 'standard',
      inlinePdfIds,
      tools,
      deferDocument: (file) =>
        inlinePdfIds.has(file.fileEntryId) ||
        (providerDocuments && isDeepseekDocument(file.mediaType)),
      target: chatAttachmentTarget(model, mode),
    });
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof FileAttachmentError) failAttachment(error);
    fail('ATTACHMENT_UNAVAILABLE', 'An attached file could not be resolved.', {
      code: 'unavailable',
    });
  }
}

/**
 * Builds the execution-time attachment payload: prepared text/documents plus
 * inline image data URLs when the model accepts images, or text omission
 * notes when it does not (image bytes are never read in that case).
 */
export async function materializeRuntimeAttachments(input: {
  files: Pick<ManagedFileResolver, 'readAsDataUrl'>;
  history: AgentMessageView[];
  inputParts: AgentInputPart[];
  modelPreflight: RuntimeModelPreflight;
  resources: TurnResourceLedger;
  signal: AbortSignal;
  contentAttachments: RuntimeAttachmentContents;
  mode?: AgentMode;
}): Promise<RuntimeAttachmentContents> {
  const {
    files,
    history,
    inputParts,
    modelPreflight,
    resources,
    signal,
    contentAttachments,
    mode = 'standard',
  } = input;
  const attachments = new Map(contentAttachments);
  if (modelPreflight.inputModalities.includes('image')) {
    const images = await resolveRuntimeImages(files, resources, signal);
    for (const [fileEntryId, image] of images) {
      attachments.set(fileEntryId, image);
    }
    return attachments;
  }

  const omitImage = (fileEntryId: string, mediaType: string) => {
    if (attachments.has(fileEntryId)) return;
    const text = unsupportedMediaNote(
      mediaType,
      NO_IMAGE_MEDIA_CAPABILITIES,
      mode === 'pure'
        ? undefined
        : {
            fileEntryId,
            name: resources.availableFiles.get(fileEntryId)?.name,
          },
    );
    if (text) attachments.set(fileEntryId, { type: 'text', text });
  };
  for (const part of inputParts) {
    if (part.type === 'file') omitImage(part.fileEntryId, part.mediaType);
  }
  for (const message of history) {
    if (message.role !== 'user') continue;
    for (const part of message.parts) {
      if (part.type === 'file' && part.purpose === 'input-attachment') {
        omitImage(part.fileEntryId, part.mediaType);
      }
    }
  }
  return attachments;
}

async function resolveRuntimeImages(
  files: Pick<ManagedFileResolver, 'readAsDataUrl'>,
  resources: TurnResourceLedger,
  signal: AbortSignal,
): Promise<RuntimeAttachmentContents> {
  const images = new Map<string, Extract<RuntimeInputPart, { type: 'file' }>>();
  for (const fact of resources.availableFiles.values()) {
    if (!isAiSupportedImageMediaType(fact.mediaType)) {
      continue;
    }
    try {
      const uri = await files.readAsDataUrl(fact, signal);
      signal.throwIfAborted();
      if (!uri || !uri.startsWith(`data:${fact.mediaType};base64,`)) {
        if (resources.inputFiles.has(fact.fileEntryId)) {
          fail('ATTACHMENT_UNAVAILABLE', 'A current managed image became unavailable.', {
            code: 'unavailable',
          });
        }
        continue;
      }
      images.set(fact.fileEntryId, {
        type: 'file',
        fileEntryId: fact.fileEntryId,
        mediaType: fact.mediaType,
        name: fact.name,
        uri,
      });
    } catch {
      if (signal.aborted) {
        throw signal.reason ?? new Error('Managed image resolution was aborted.');
      }
      if (resources.inputFiles.has(fact.fileEntryId)) {
        fail('ATTACHMENT_UNAVAILABLE', 'A current managed image could not be read.', {
          code: 'unavailable',
        });
      }
    }
  }
  return images;
}
