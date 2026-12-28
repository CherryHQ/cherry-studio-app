import type { ImageGenerationMode, ParamValues } from '@cherrystudio/provider-registry';

import type { ComposerAttachmentReady } from '@/frontend/components/Composer/utils/composerAttachments';
import type { UniqueModelId } from '@/shared/data/types/model';

export type PaintingInputSubmission = {
  attachments: readonly ComposerAttachmentReady[];
  mode: ImageGenerationMode;
  modelId: UniqueModelId;
  modelName: string;
  paramValues: ParamValues;
  prompt: string;
  /** Human editing brief for the current transcript; the model receives `prompt`. */
  displayPrompt?: string;
};

export type PaintingPromptPreparation = (
  text: string,
  images: readonly ComposerAttachmentReady[],
) => string | { prompt: string; displayPrompt: string };
