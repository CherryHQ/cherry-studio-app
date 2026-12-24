import { APICallError } from '@ai-sdk/provider';
import type { FetchFunction } from '@ai-sdk/provider-utils';

import { createTimeoutSignal, isTerminalHttpStatus, pollImageTask } from '../transportUtils';

const PENDING_STATUSES = new Set(['queued', 'pending', 'running', 'processing', 'in_progress']);
const POLL_TIMEOUT_MS = 5 * 60_000;

export type AihubmixImageRoute = 'unified' | 'legacy' | 'doubao';

export type AihubmixImageTaskResult = {
  apiRoot: string;
  authorization?: string;
  taskId?: string;
  images: readonly (string | Uint8Array)[];
};

type ImageRequest = {
  apiRoot: string;
  url: string;
  route: AihubmixImageRoute;
  fetch: FetchFunction;
  headers: Record<string, string>;
  signal?: AbortSignal;
  onResult?: (result: AihubmixImageTaskResult) => void;
};

type ImageRequestDiagnostic = {
  url: string;
  stage: 'submit' | 'poll';
  taskId?: string;
  statusCode?: number;
  code?: string;
  protocol: string;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function requestError(message: string, { url, statusCode, ...details }: ImageRequestDiagnostic) {
  const parsed = new URL(url);
  return Object.assign(
    new APICallError({
      message,
      url: parsed.origin + parsed.pathname,
      statusCode,
      requestBodyValues: {},
      isRetryable: false,
    }),
    details,
  );
}

function readTask(payload: unknown) {
  const root = record(payload);
  const task = record(root?.task) ?? root;
  const id = nonEmptyString(task?.task_id) ?? nonEmptyString(task?.id);
  return {
    taskId: id && /^[\w-]+$/.test(id) ? id : undefined,
    status: nonEmptyString(task?.status),
    error: record(task?.error),
    items: Array.isArray(root?.output)
      ? root.output
      : Array.isArray(root?.data)
        ? root.data
        : Array.isArray(task?.images)
          ? task.images
          : [],
  };
}

type ImageTask = ReturnType<typeof readTask>;

function readImages(
  task: ImageTask,
  diagnostic: ImageRequestDiagnostic,
  route: AihubmixImageRoute,
) {
  if (task.status === 'failed' || task.status === 'cancelled') {
    throw providerError(task.error, `Image generation task ${task.status}`, diagnostic);
  }
  if (task.status && PENDING_STATUSES.has(task.status)) return undefined;

  const images = task.items.flatMap((item: unknown) => {
    const fields = record(item);
    const url = nonEmptyString(fields?.content_url) ?? nonEmptyString(fields?.url);
    if (url) return [url];
    const base64 = nonEmptyString(fields?.b64_json) ?? nonEmptyString(fields?.base64_json);
    if (base64) return [route === 'doubao' ? `data:image/png;base64,${base64}` : base64];
    const legacyImage = nonEmptyString(item);
    return legacyImage === undefined ? [] : [legacyImage];
  });
  if (images.length > 0) return images;

  throw requestError(
    task.status === 'completed'
      ? 'Image task completed without usable image fields'
      : 'Image response missing expected image fields or a recognized pending task status',
    { ...diagnostic, code: 'invalid_response' },
  );
}

function providerError(
  error: Record<string, unknown> | undefined,
  message: string,
  diagnostic: ImageRequestDiagnostic,
) {
  const code = nonEmptyString(error?.code);
  const detail = [code, nonEmptyString(error?.message)].filter(Boolean).join(': ');
  return requestError(detail ? `${message}: ${detail}` : message, { ...diagnostic, code });
}

async function readResponse(
  json: () => unknown,
  diagnostic: ImageRequestDiagnostic & { statusCode: number },
) {
  const { statusCode } = diagnostic;
  const isSuccess = statusCode >= 200 && statusCode < 300;
  let payload: unknown;
  try {
    payload = await json();
  } catch {
    if (isSuccess) {
      throw requestError('Image response parse failed: response body is not valid JSON', {
        ...diagnostic,
        code: 'invalid_response',
      });
    }
  }
  if (!isSuccess) {
    const root = record(payload);
    throw providerError(
      record(root?.error) ?? root,
      `Image ${diagnostic.stage} failed with HTTP ${statusCode}`,
      diagnostic,
    );
  }
  return readTask(payload);
}

async function pollTask(request: ImageRequest, taskId: string) {
  const path = request.route === 'unified' ? '/ai/v1/images' : '/api/async/tasks';
  const diagnostic = {
    url: `${request.apiRoot}${path}/${encodeURIComponent(taskId)}`,
    stage: 'poll',
    taskId,
    protocol: 'aihubmix-async-images',
  } as const;
  const deadline = createTimeoutSignal(
    request.signal,
    POLL_TIMEOUT_MS,
    'Image task polling timeout',
  );
  try {
    return await pollImageTask(
      { interval: 2_000, maxAttempts: 150, signal: deadline.signal },
      async (signal) => {
        const response = await request
          .fetch(diagnostic.url, {
            method: 'GET',
            headers: request.headers,
            signal,
            redirect: 'error',
          })
          .catch(() => {
            signal?.throwIfAborted();
            throw new Error('Image task poll network request failed');
          });
        const responseDiagnostic = { ...diagnostic, statusCode: response.status };
        return readImages(
          await readResponse(() => response.json(), responseDiagnostic),
          responseDiagnostic,
          request.route,
        );
      },
      (images) => images !== undefined,
      (error) =>
        APICallError.isInstance(error) &&
        (error.statusCode === undefined ||
          error.statusCode < 400 ||
          isTerminalHttpStatus(error.statusCode)),
    );
  } catch (error) {
    request.signal?.throwIfAborted();
    if (APICallError.isInstance(error)) throw error;
    const timedOut =
      deadline.signal.aborted ||
      (error instanceof Error && error.message === 'Task polling timeout');
    throw requestError(
      timedOut
        ? 'Image task polling timed out'
        : 'Image task polling failed after repeated network errors',
      { ...diagnostic, code: timedOut ? 'ETIMEDOUT' : 'no_response' },
    );
  } finally {
    deadline.cleanup();
  }
}

export async function submitAihubmixImage(request: ImageRequest, body: Record<string, unknown>) {
  const { headers, route } = request;
  const protocol =
    route === 'unified'
      ? 'aihubmix-async-images'
      : route === 'doubao'
        ? 'aihubmix-doubao-images'
        : 'openai-images';
  const response = await request
    .fetch(request.url, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: request.signal,
      redirect: 'error',
    })
    .catch(() => {
      request.signal?.throwIfAborted();
      throw requestError('Image submit failed: network request failed', {
        url: request.url,
        stage: 'submit',
        protocol,
        code: 'no_response',
      });
    });
  const diagnostic = {
    url: request.url,
    stage: 'submit',
    protocol,
    statusCode: response.status,
  } as const;
  return finishImageTask(
    request,
    await readResponse(() => response.json(), diagnostic),
    diagnostic,
  );
}

export async function recoverAihubmixLegacyEdit(error: unknown, request: ImageRequest) {
  if (!APICallError.isInstance(error) || error.statusCode !== 200 || !error.responseBody) {
    throw error;
  }
  const diagnostic = {
    url: error.url,
    stage: 'submit',
    protocol: 'openai-images',
    statusCode: error.statusCode,
  } as const;
  const responseBody = error.responseBody;
  const task = await readResponse(() => JSON.parse(responseBody), diagnostic);
  return finishImageTask(request, task, diagnostic);
}

async function finishImageTask(
  request: ImageRequest,
  task: ImageTask,
  diagnostic: ImageRequestDiagnostic,
) {
  const taskId = task.taskId;
  const immediateImages = readImages(task, { ...diagnostic, taskId }, request.route);
  const images = immediateImages ?? (taskId ? await pollTask(request, taskId) : undefined);
  if (!images) {
    throw requestError('Image response missing task ID', {
      ...diagnostic,
      code: 'invalid_response',
    });
  }
  request.onResult?.({
    apiRoot: request.apiRoot,
    authorization: request.headers.authorization,
    taskId,
    images,
  });
  return images;
}
