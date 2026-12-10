import { useEffect } from 'react';

import {
  useComposerActions,
  useComposerAttachments,
  useComposerDraftSelector,
  useComposerIsSubmitting,
  type ComposerSendPayload,
} from '@/frontend/components/Composer';
import {
  appendComposerAttachments,
  isComposerAttachmentReady,
  type ComposerAttachmentReady,
} from '@/frontend/components/Composer/utils/composerAttachments';
import { useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { useBackendModule } from '@/frontend/data';
import { FileAttachmentError, type FileAttachmentFact } from '@/shared/contracts/fileAttachment';
import type { FileEntryId } from '@/shared/data/types/file';
import type { Model } from '@/shared/data/types/model';
import {
  type ImageParamDraft,
  isImageParamDraftValid,
  prepareImageParamValues,
  reconcileImageParamDraft,
  updateImageParamDraft,
} from '@/shared/utils/imageGenerationParams';
import {
  createPaintingGenerationStrategy,
  PaintingGenerationError,
} from '@/shared/utils/paintingGenerationStrategy';

import type { PaintingInputSubmission, PaintingPromptPreparation } from './PaintingInput';
import { usePaintingInputSession } from './PaintingInputProvider';

const selectHasNonEmptyDraft = (draft: string) => draft.trim().length > 0;

export function usePaintingInput({
  model,
  initialParamValues,
  onGenerate,
  preparePrompt,
  onSubmissionSettled,
  attachmentsEnabled = true,
}: {
  model: Model | undefined;
  initialParamValues?: ImageParamDraft;
  onGenerate(input: PaintingInputSubmission): Promise<unknown>;
  preparePrompt?: PaintingPromptPreparation;
  onSubmissionSettled?: () => void;
  /** Question editing keeps the original attachments, so none may be added. */
  attachmentsEnabled?: boolean;
}) {
  const file = useBackendModule('file');
  const attachments = useComposerAttachments();
  const isSubmitting = useComposerIsSubmitting();
  const hasNonEmptyDraft = useComposerDraftSelector(selectHasNonEmptyDraft);
  const { removeAttachment, replaceAttachment: replaceComposerAttachment } = useComposerActions();
  const session = usePaintingInputSession();
  const { reference } = session;
  const strategy = createPaintingGenerationStrategy(model);
  const selection = reference.selection;
  const resolvedReference = useResolvedFile(selection?.image.fileEntryId);
  const referenceFact = resolvedReference.data
    ? {
        fileEntryId: resolvedReference.data.entry.id,
        mediaType: resolvedReference.data.entry.mediaType,
        name: resolvedReference.data.entry.filename,
        size: resolvedReference.data.entry.size,
      }
    : undefined;
  const isAutomatic = selection?.origin === 'automatic';
  const isReferencePaused = Boolean(
    isAutomatic &&
    (!strategy.acceptsImages ||
      attachments.length > 0 ||
      (!resolvedReference.isLoading && (!referenceFact || !strategy.canReference(referenceFact)))),
  );
  const referenceAttachment: ComposerAttachmentReady | undefined =
    attachmentsEnabled && selection && !isReferencePaused
      ? {
          ...selection.image,
          ...referenceFact,
          id: `reference:${selection.image.fileEntryId}`,
          kind: 'image',
          status: 'ready',
          uri: resolvedReference.data?.uri ?? '',
        }
      : undefined;
  const submittedAttachments = referenceAttachment
    ? appendComposerAttachments(attachments, [referenceAttachment])
    : attachments;
  const explicitMode =
    strategy.canUpscale && session.explicitMode === 'upscale' ? ('upscale' as const) : undefined;
  const isUpscale = explicitMode === 'upscale';
  const resolvedMode = strategy.resolveParameters(submittedAttachments.length, explicitMode);
  const parameterKey = JSON.stringify([
    model?.id,
    resolvedMode?.mode ?? explicitMode ?? strategy.resolveMode(submittedAttachments.length),
  ]);
  const storedDraft = session.parameterDrafts[parameterKey];
  const paramValues =
    storedDraft?.values ??
    reconcileImageParamDraft(
      session.lastParameterDraft?.modelId === model?.id
        ? (session.lastParameterDraft?.values ?? {})
        : (initialParamValues ?? {}),
      resolvedMode,
    );
  const { setParameterDraft } = session;
  const modelId = model?.id;
  const mode = resolvedMode?.mode;
  // Retain the committed controls in the longer-lived session, including defaults.
  useEffect(() => {
    if (modelId && mode) setParameterDraft(parameterKey, { modelId, values: paramValues });
  }, [mode, modelId, parameterKey, paramValues, setParameterDraft]);
  const isCheckingReference = Boolean(referenceAttachment && resolvedReference.isLoading);
  const isReferenceUnavailable = Boolean(
    referenceAttachment && !resolvedReference.isLoading && !referenceFact,
  );
  // Model, attachment, and parameter compatibility are submit-time feedback,
  // just like the chat composer. Keep the action available whenever this draft
  // represents an operation; ComposerSurface will restore the draft and report
  // the typed issue if the strategy rejects it.
  const hasSendIntent =
    hasNonEmptyDraft ||
    submittedAttachments.length > 0 ||
    !strategy.requiresPrompt(submittedAttachments.length, explicitMode);
  const canSend = hasSendIntent && !isCheckingReference && !isSubmitting;
  const isParamDraftValid = isImageParamDraftValid(paramValues, resolvedMode);

  return {
    strategy,
    reference,
    referenceAttachment,
    attachments: submittedAttachments,
    paramValues,
    resolvedMode,
    isUpscale,
    isParamDraftValid,
    isSubmitting,
    canSend,
    resetParams: () => {
      if (model && resolvedMode) {
        session.setParameterDraft(parameterKey, {
          modelId: model.id,
          values: reconcileImageParamDraft({}, resolvedMode),
        });
      }
    },
    setParamValue: (key: string, value: unknown) => {
      if (model)
        session.updateParameterDraft(parameterKey, model.id, paramValues, (current) =>
          updateImageParamDraft(current, key, value, resolvedMode),
        );
    },
    removeAttachment: (id: string) => {
      const attachment = submittedAttachments.find((item) => item.id === id);
      if (attachment?.fileEntryId === selection?.image.fileEntryId) reference.clear();
      removeAttachment(id);
    },
    replaceAttachment: (
      attachmentId: string,
      sourceId: FileEntryId,
      replacement: ComposerAttachmentReady,
    ) => {
      if (referenceAttachment && attachmentId === referenceAttachment.id) {
        reference.select({
          fileEntryId: replacement.fileEntryId,
          mediaType: replacement.mediaType,
          name: replacement.name,
          size: replacement.size,
        });
        return true;
      }
      return replaceComposerAttachment(attachmentId, sourceId, replacement);
    },
    async send({ attachments: manualAttachments, text }: ComposerSendPayload) {
      try {
        const images = referenceAttachment
          ? appendComposerAttachments(manualAttachments, [referenceAttachment]).filter(
              isComposerAttachmentReady,
            )
          : [...manualAttachments];
        // Image-local editing instructions must be frozen before validation and file preparation.
        const preparedPrompt = isUpscale ? text : (preparePrompt?.(text, images) ?? text);
        const promptSnapshot =
          typeof preparedPrompt === 'string' ? preparedPrompt : preparedPrompt.prompt;
        const displayPrompt =
          typeof preparedPrompt === 'string' ? undefined : preparedPrompt.displayPrompt;
        if (!model) throw new PaintingGenerationError({ code: 'model-unavailable' });
        if (isReferenceUnavailable || isCheckingReference)
          throw new FileAttachmentError({
            code: 'unavailable',
            fileEntryId: selection?.image.fileEntryId,
          });
        if (!isImageParamDraftValid(paramValues, resolvedMode))
          throw new PaintingGenerationError({ code: 'invalid-parameters' });
        const paramValuesSnapshot = prepareImageParamValues(
          paramValues,
          model.imageGeneration,
          resolvedMode,
        );
        const modeOverride = explicitMode ? { mode: explicitMode } : undefined;
        // Pure preflight happens before any asynchronous work and never repairs input.
        strategy.prepare({
          images: images.map(toFileFact),
          prompt: promptSnapshot,
          paramValues: paramValuesSnapshot,
          ...modeOverride,
        });
        reference.beginSubmission(images);
        try {
          const prepared = await file.prepareAttachments({
            fileEntryIds: images.map((image) => image.fileEntryId),
            target: strategy.resolveAttachmentTarget(explicitMode),
          });
          const actualImages = prepared.map(({ entry, uri }) => ({
            id: `file:${entry.id}`,
            fileEntryId: entry.id,
            mediaType: entry.mediaType,
            name: entry.filename,
            size: entry.size,
            uri,
            kind: 'image' as const,
            status: 'ready' as const,
          }));
          const request = strategy.prepare({
            images: actualImages.map(toFileFact),
            prompt: promptSnapshot,
            paramValues: paramValuesSnapshot,
            ...modeOverride,
          });
          await onGenerate({
            ...request,
            displayPrompt,
            attachments: actualImages,
            modelId: model.id,
            modelName: model.name,
          });
          if (isUpscale) session.setExplicitMode(undefined);
        } catch (error) {
          reference.rejectSubmission();
          throw error;
        }
      } finally {
        onSubmissionSettled?.();
      }
    },
  };
}

function toFileFact(attachment: ComposerAttachmentReady): FileAttachmentFact {
  return {
    fileEntryId: attachment.fileEntryId,
    mediaType: attachment.mediaType,
    name: attachment.name,
    // Legacy draft attachments may omit size. Admission resolves authoritative metadata.
    size: attachment.size ?? 0,
  };
}
