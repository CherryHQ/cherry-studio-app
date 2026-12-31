import * as z from 'zod';

import { VideoCompositionSchema } from '@/shared/data/types/videoEditing';

import type { ExportFile } from '../fileExport';

export const VideoTransferSchema = z.strictObject({
  composition: VideoCompositionSchema,
  originals: z.boolean(),
  prompts: z.boolean(),
  references: z.boolean(),
});
export type VideoTransfer = z.infer<typeof VideoTransferSchema>;

export type TransferMember = {
  fileId: string;
  updatedAt: number;
  name: string;
  size: number;
  mediaType: string;
};

/** Only the JSON and the explicitly reviewed file bytes leave the app. */
export type VideoTransferReview = {
  json: string;
  members: TransferMember[];
  omittedPrompts: number;
};
export type VideoTransferArtifact = {
  file: ExportFile;
  release(): void;
};
export interface VideoTransferModule {
  review(input: VideoTransfer, signal: AbortSignal): Promise<VideoTransferReview>;
  prepare(
    input: VideoTransfer,
    review: VideoTransferReview,
    signal: AbortSignal,
  ): Promise<VideoTransferArtifact>;
}
