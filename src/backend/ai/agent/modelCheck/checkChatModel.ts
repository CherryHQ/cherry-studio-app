import { v4 as uuid } from 'uuid';

import { normalizeAiError } from '@/backend/utils/normalizeAiError';
import type { ChatModelCheckResult } from '@/shared/contracts/models';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { Model } from '@/shared/data/types/model';
import { classifyAiFailureReason } from '@/shared/utils/aiFailure';

import type { AgentRuntime, RuntimeUsageReport } from '../runtime';

const CHAT_CHECK_TIMEOUT_MS = 20_000;

/** Uses the bound conversation Runtime without creating a transcript or exposing tools. */
export async function checkChatModel(
  runtime: Pick<AgentRuntime, 'open'>,
  model: Model,
  options: {
    apiKeyOverride?: string;
    onUsage: (report: RuntimeUsageReport, requestId: string) => Promise<void>;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<ChatModelCheckResult> {
  options.signal?.throwIfAborted();
  const session = await runtime.open();
  const turnId = uuid();
  const startedAt = performance.now();
  const usage = new Map<string, RuntimeUsageReport>();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  let timedOut = false;
  const canDisableReasoning = model.reasoning?.selectableEfforts.includes('none') ?? false;
  const requiresReasoning = model.reasoning !== undefined && !canDisableReasoning;

  try {
    options.signal?.throwIfAborted();
    const events = session.execute({
      ...(options.apiKeyOverride !== undefined && { apiKeyOverride: options.apiKeyOverride }),
      contextCheckpoint: null,
      history: [],
      input: [{ type: 'text', text: 'Reply with OK.' }],
      instructions: '',
      model: { modelId: model.modelId, providerId: model.providerId },
      options: {
        maxOutputTokens: Math.min(model.maxOutputTokens ?? 4096, requiresReasoning ? 4096 : 64),
        reasoningEffort: canDisableReasoning ? 'none' : 'default',
      },
      // A health check has no conversation; each probe is its own session.
      sessionId: uuid(),
      tools: [],
      turnId,
    });
    const consume = async (): Promise<ChatModelCheckResult> => {
      let hasText = false;
      for await (const event of events) {
        if (event.type === 'usage') usage.set(event.requestId, event);
        if (event.type === 'text.delta' && event.text.trim()) hasText = true;
        if (
          (event.type === 'part.add' || event.type === 'part.replace') &&
          event.part.type === 'text' &&
          event.part.text.trim()
        )
          hasText = true;
        if (event.type === 'failed')
          return { status: 'failed', reasonCode: classifyAiFailureReason(event.error) };
        if (event.type === 'completed')
          return hasText
            ? { status: 'success', latency: Math.round(performance.now() - startedAt) }
            : { status: 'failed', reasonCode: 'unknown', issue: 'empty_response' };
      }
      return { status: 'failed', reasonCode: 'unknown' };
    };
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(options.signal?.reason ?? new Error('Chat model check cancelled'));
      options.signal?.addEventListener('abort', abort, { once: true });
      if (options.signal?.aborted) abort();
      timeout = setTimeout(() => {
        timedOut = true;
        reject(new Error('Chat model check timed out'));
      }, options.timeoutMs ?? CHAT_CHECK_TIMEOUT_MS);
    });
    const result = await Promise.race([consume(), cancelled]);
    options.signal?.throwIfAborted();
    return result;
  } catch (error) {
    options.signal?.throwIfAborted();
    return {
      status: 'failed',
      reasonCode: timedOut ? 'timeout' : classifyAiFailureReason(normalizeAiError(error)),
    };
  } finally {
    if (timeout) clearTimeout(timeout);
    if (abort) options.signal?.removeEventListener('abort', abort);
    // Cleanup cannot replace the probe result or the caller's cancellation.
    try {
      await session.close();
    } catch {
      loggerService.withContext('ModelsModule').warn('Failed to close model check session');
    }
    for (const report of usage.values()) await options.onUsage(report, report.requestId);
  }
}
