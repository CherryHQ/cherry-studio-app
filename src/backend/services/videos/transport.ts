import type { VideoDestination } from '@/shared/contracts/videos';
import type { VideoRequest } from '@/shared/data/types/video';

// Ephemeral backend-only results. Job metadata must never include download URLs or credentials.
export type VideoArtifact =
  | { kind: 'public'; url: string }
  | { kind: 'private'; read: (maxBytes: number, signal: AbortSignal) => Promise<Uint8Array> };

export type VideoPoll =
  | { state: 'running'; progress?: number }
  | { state: 'failed' }
  | { state: 'ready'; artifacts: VideoArtifact[] };

export interface VideoSession {
  readonly sourceSeconds?: { min: number; max: number };
  readonly accountFingerprint: string;
  submit(media: ReadonlyMap<string, string>, signal: AbortSignal): Promise<string>;
  poll(taskId: string, signal: AbortSignal): Promise<VideoPoll>;
}

export interface VideoAi {
  openVideoSession(
    request: VideoRequest,
    intentId: string,
  ): Promise<VideoSession & { destination: VideoDestination }>;
}
