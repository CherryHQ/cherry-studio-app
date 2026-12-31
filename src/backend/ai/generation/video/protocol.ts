import * as z from 'zod';

import type { HttpClient, HttpQuery } from '@/backend/services/http';
import { isPublicWebUrl } from '@/backend/services/http';
import type { VideoArtifact, VideoPoll } from '@/backend/services/videos/transport';
import type { VideoRequest } from '@/shared/data/types/video';

export interface VideoSubmission {
  model: string;
  prompt: string;
  firstFrame?: string;
  lastFrame?: string;
  images: string[];
  audio?: string;
  video?: string;
  request: VideoRequest;
}

export interface Protocol {
  submit(api: VideoApi, input: VideoSubmission): Promise<string>;
  poll(api: VideoApi, id: string): Promise<VideoPoll>;
}

// Even an opaque task ID from a response or a restored job must be safe as one path segment.
const idSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_:.~-]*$/);
export function taskId(value: unknown): string {
  const result = idSchema.safeParse(value);
  if (!result.success) throw new Error('Invalid video task identifier');
  return result.data;
}

export function publicResult(urls: unknown[]): VideoPoll {
  if (!urls.length) throw new Error('Video output missing');
  const artifacts = urls.map((value): VideoArtifact => {
    const url =
      typeof value === 'string' && z.url().safeParse(value).success ? new URL(value) : null;
    if (!url || url.protocol !== 'https:' || !isPublicWebUrl(url))
      throw new Error('Invalid video output');
    return { kind: 'public', url: url.href };
  });
  return { state: 'ready', artifacts };
}

export function running(progress?: number): VideoPoll {
  return progress !== undefined && Number.isFinite(progress)
    ? { state: 'running', progress: Math.max(0, Math.min(99, progress)) }
    : { state: 'running' };
}

/** A single request per operation. Only the job owner can decide when to poll again. */
export function createVideoApi(http: HttpClient, signal: AbortSignal) {
  const common = {
    redirect: 'error',
    credentials: 'omit',
    maxResponseBytes: 1024 * 1024,
    signal,
  } as const;
  return {
    async post(path: string, body: unknown) {
      return (await http.request({ ...common, method: 'POST', path, body })).data;
    },
    async get(path: string, query?: HttpQuery) {
      return (
        await http.request({ ...common, method: 'GET', path, query, logPath: '/video/status' })
      ).data;
    },
    content(path: string, query?: HttpQuery): VideoArtifact {
      return {
        kind: 'private',
        read: async (maxBytes, downloadSignal) => {
          const result = await http.request<ArrayBuffer>({
            ...common,
            method: 'GET',
            path,
            query,
            logPath: '/video/content',
            responseType: 'arraybuffer',
            maxResponseBytes: maxBytes,
            signal: downloadSignal,
            timeoutMs: 120_000,
          });
          return new Uint8Array(result.data);
        },
      };
    },
  };
}
type VideoApi = ReturnType<typeof createVideoApi>;
