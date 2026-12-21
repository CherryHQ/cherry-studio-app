import type { ModelService } from '@/backend/data/services/ModelService';
import type { ScreenAwakePort } from '@/backend/services/screenAwake';
import { raceAbort } from '@/backend/utils/raceAbort';
import type { AgentAutoConfigureModule } from '@/shared/contracts/agentAutoConfigure';
import {
  CLOUD_PROVIDER_ID,
  type CloudModule,
  isCloudModelDefinitelyUnavailable,
} from '@/shared/contracts/cloud';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { isUniqueModelId, parseUniqueModelId } from '@/shared/data/types/model';

import {
  AGENT_AUTO_CONFIG_SYSTEM_PROMPT,
  buildAgentAutoConfigureUserContent,
  parseAgentAutoConfigureDraft,
  readAgentAutoConfigureProgress,
} from './agentAutoConfigureParser';

const DEFAULT_TIMEOUT_MS = 25_000;
const logger = loggerService.withContext('AgentAutoConfigureModule');

/**
 * Silent, read-only Agent auto-configuration workflow powered by the global default model.
 * Any model, timeout, provider, or parse issue degrades cleanly to a `fallback` result;
 * only an explicit caller abort rejects so cancellation stops immediately.
 */
export function createAgentAutoConfigureModule({
  ai,
  cloud,
  preference,
  models,
  screenAwake,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: {
  ai: {
    generateText(
      request: {
        model: { providerId: string; modelId: string };
        instructions: string;
        text: string;
        options: { reasoningEffort: 'none' };
      },
      options: { signal?: AbortSignal; onText?: (text: string) => void },
    ): Promise<{ finishReason: string; text: string }>;
  };
  cloud: Pick<CloudModule, 'getState' | 'refresh'>;
  preference: {
    get(key: 'agent.default_model_id'): Promise<string | null>;
  };
  models: Pick<ModelService, 'getById'>;
  screenAwake?: ScreenAwakePort;
  timeoutMs?: number;
}): AgentAutoConfigureModule {
  return {
    async generate(input, { signal, onProgress } = {}) {
      signal?.throwIfAborted();
      if (!input.name.trim()) {
        return { status: 'fallback', reason: 'failed' };
      }

      const modelId = await preference.get('agent.default_model_id');
      signal?.throwIfAborted();

      const model =
        modelId && isUniqueModelId(modelId) && (await models.getById(modelId))
          ? parseUniqueModelId(modelId)
          : undefined;

      let cloudModelUnavailable = false;
      if (model?.providerId === CLOUD_PROVIDER_ID) {
        const cloudState = cloud.getState();
        cloudModelUnavailable = isCloudModelDefinitelyUnavailable(
          cloudState,
          model.modelId,
          'general',
        );
        if (cloudModelUnavailable && cloudState.phase === 'ready' && !cloudState.accountIssue) {
          signal?.throwIfAborted();
          try {
            const refresh = cloud.refresh('if-stale');
            await (signal ? raceAbort(refresh, signal) : refresh);
          } catch {
            // Recheck the current Cloud state even if the refresh fails.
          }
          signal?.throwIfAborted();
          cloudModelUnavailable = isCloudModelDefinitelyUnavailable(
            cloud.getState(),
            model.modelId,
            'general',
          );
        }
      }

      if (!model || cloudModelUnavailable) {
        return { status: 'fallback', reason: 'model-unavailable' };
      }

      signal?.throwIfAborted();
      const combined = new AbortController();
      let timedOut = false;

      const onCallerAbort = () => {
        combined.abort(signal?.reason);
      };
      signal?.addEventListener('abort', onCallerAbort, { once: true });

      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        combined.abort(new Error('Agent auto-configure timed out.'));
      }, timeoutMs);

      let lease = screenAwake?.acquire('agent-auto-configure');
      const release = () => {
        const activeLease = lease;
        lease = undefined;
        activeLease?.release();
      };

      try {
        const result = await raceAbort(
          ai.generateText(
            {
              model,
              instructions: AGENT_AUTO_CONFIG_SYSTEM_PROMPT,
              text: buildAgentAutoConfigureUserContent(input),
              options: { reasoningEffort: 'none' },
            },
            {
              signal: combined.signal,
              onText: onProgress
                ? (content) => {
                    if (combined.signal.aborted || signal?.aborted) return;
                    onProgress(readAgentAutoConfigureProgress(content));
                  }
                : undefined,
            },
          ),
          combined.signal,
        );

        signal?.throwIfAborted();
        const draft = parseAgentAutoConfigureDraft(result.text, input.catalogs);
        if (!draft) {
          logger.warn('Auto-configure model returned unusable output');
          return { status: 'fallback', reason: 'invalid-output' };
        }
        return { status: 'generated', draft };
      } catch (error) {
        signal?.throwIfAborted();
        if (timedOut) {
          logger.warn('Auto-configure timed out, falling back to default configuration');
          return { status: 'fallback', reason: 'timeout' };
        }
        logger.warn('Auto-configure failed, falling back to default configuration', { error });
        return { status: 'fallback', reason: 'failed' };
      } finally {
        clearTimeout(timeoutTimer);
        signal?.removeEventListener('abort', onCallerAbort);
        release();
      }
    },
  };
}
