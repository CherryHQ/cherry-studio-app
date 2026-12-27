import type { FileEntry } from '@/shared/data/types/file';
import type { VideoComposition } from '@/shared/data/types/videoEditing';

export type VideoSource = {
  fileId: string;
  filename: string;
  size: number;
  width: number;
  height: number;
  durationMs: number;
  hasAudio: boolean;
};

export type VideoExportReview = {
  durationMs: number;
  hasAudio: boolean;
  estimatedBytes: number;
  availableBytes: number | null;
};

export class VideoEditError extends Error {
  constructor(readonly code: 'client' | 'source' | 'range' | 'space' | 'render') {
    super(code);
    this.name = 'VideoEditError';
  }
}

export interface VideoEditingModule {
  inspect(fileId: string, signal: AbortSignal): Promise<VideoSource>;
  review(input: VideoComposition, signal: AbortSignal): Promise<VideoExportReview>;
  compose(input: VideoComposition, title: string, signal: AbortSignal): Promise<FileEntry>;
  frame(fileId: string, positionMs: number, signal: AbortSignal): Promise<FileEntry>;
}
