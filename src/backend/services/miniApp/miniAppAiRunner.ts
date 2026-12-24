import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';

import type { ModelService } from '@/backend/data/services/ModelService';
import type { ScreenAwakePort } from '@/backend/services/screenAwake';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import {
  CLOUD_PROVIDER_ID,
  type CloudModule,
  cloudModelUnavailable,
  isCloudModelDefinitelyUnavailable,
} from '@/shared/contracts/cloud';
import { isUniqueModelId, type Model, parseUniqueModelId } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import {
  MINI_APP_LIMITS,
  encodeBytesToBase64,
  MiniAppError,
  resolveLocalizedText,
  type MiniAppAiCapabilities,
  type MiniAppAiChatChunk,
  type MiniAppAiChatMessage,
  type MiniAppAiChatRequest,
  type MiniAppModelSlot,
  type MiniAppModelSlots,
  type MiniAppRecord,
} from '@/shared/miniApp';
import {
  imageMediaTypeFromHeader,
  isAiSupportedImageMediaType,
} from '@/shared/utils/imageFileTypes';
import { supportsChatImageInput } from '@/shared/utils/modelCapabilities';
import { MODEL_SELECTIONS, matchesModelTypeFilter } from '@/shared/utils/modelPurpose';

type ResolvedMessage = Omit<MiniAppAiChatMessage, 'images'> & {
  images?: { mimeType: string; data: string }[];
};

export type MiniAppAiTextGenerator = {
  generateText(
    request: {
      model: { providerId: string; modelId: string };
      instructions: string;
      text: string;
      messages?: readonly ResolvedMessage[];
      options: { reasoningEffort: 'auto' | 'none' };
    },
    options: {
      signal?: AbortSignal;
      onChunk?: (chunk: MiniAppAiChatChunk) => void;
      source?: { type: 'mini-app'; id: string; name: string | null; icon: string | null };
    },
  ): Promise<{ finishReason: string; text: string }>;
};

export type MiniAppAiRunnerDependencies = {
  ai: MiniAppAiTextGenerator;
  loadImage?: (appId: string, name: string) => Promise<Uint8Array | null>;
  cloud: Pick<CloudModule, 'getState' | 'refresh'>;
  models: Pick<ModelService, 'getById'>;
  getProvider: (id: string) => Promise<Provider>;
  isModelSupported: (provider: Provider, model: Model) => boolean;
  preference: {
    get(key: 'agent.default_model_id' | 'agent.session_naming.model_id'): Promise<string | null>;
  };
  screenAwake?: ScreenAwakePort;
  locale: () => string;
  now?: () => number;
};

const RATE_WINDOW_MS = 60_000;

export class MiniAppAiRunner {
  private readonly activeCalls = new Map<string, Map<string, AbortController>>();
  private readonly callTimestamps = new Map<string, number[]>();
  private readonly now: () => number;

  constructor(private readonly deps: MiniAppAiRunnerDependencies) {
    this.now = deps.now ?? Date.now;
  }

  private async resolveSlotModel(app: MiniAppRecord, slot: MiniAppModelSlot, signal?: AbortSignal) {
    const override = slot === 'quick' ? app.modelSlots.quickModelId : app.modelSlots.defaultModelId;
    const candidateId =
      override ??
      (slot === 'quick'
        ? ((await this.deps.preference.get('agent.session_naming.model_id')) ??
          (await this.deps.preference.get('agent.default_model_id')))
        : await this.deps.preference.get('agent.default_model_id'));

    return this.resolveModel(candidateId, 'run', signal);
  }

  async validateModelSlots(slots: MiniAppModelSlots) {
    // Validate the complete patch before persisting either slot. Clearing restores inheritance.
    const ids = new Set([slots.defaultModelId, slots.quickModelId]);
    await Promise.all(
      Array.from(ids, async (id) => {
        if (id != null && !(await this.resolveModel(id, 'select'))) {
          throw new MiniAppError(
            'Unavailable',
            'The selected model is unavailable for this MiniApp.',
          );
        }
      }),
    );
  }

  private async resolveModel(
    candidateId: string | null,
    intent: 'select' | 'run',
    signal?: AbortSignal,
  ) {
    if (!candidateId || !isUniqueModelId(candidateId)) return null;
    const { modelType, cloudUse } = MODEL_SELECTIONS.miniApp;
    const configured = await this.deps.models.getById(candidateId);
    if (!configured || !matchesModelTypeFilter(configured, modelType)) return null;
    if (!configured.isEnabled || configured.isHidden) return null;

    const parsed = parseUniqueModelId(candidateId);
    const provider = await this.deps.getProvider(parsed.providerId);
    if (!provider.isEnabled || !this.deps.isModelSupported(provider, configured)) return null;
    if (parsed.providerId === CLOUD_PROVIDER_ID) {
      const state = this.deps.cloud.getState();
      // New selections need a current offer. Existing references retain request-time
      // admission while the cloud catalog is still loading.
      if (intent === 'select') {
        return cloudModelUnavailable(state, parsed.modelId, cloudUse)
          ? null
          : { parsed, configured };
      }
      let unavailable = isCloudModelDefinitelyUnavailable(state, parsed.modelId, cloudUse);
      if (unavailable && state.phase === 'ready' && !state.accountIssue) {
        try {
          const refresh = this.deps.cloud.refresh('if-stale');
          await (signal ? raceAbort(refresh, signal) : refresh);
        } catch {
          // Recheck live cloud state after refresh attempt.
        }
        unavailable = isCloudModelDefinitelyUnavailable(
          this.deps.cloud.getState(),
          parsed.modelId,
          cloudUse,
        );
      }
      if (unavailable) return null;
    }

    return { parsed, configured };
  }

  async getCapabilities(
    app: MiniAppRecord,
    slot: MiniAppModelSlot = 'default',
    signal?: AbortSignal,
  ): Promise<MiniAppAiCapabilities> {
    const resolved = await this.resolveSlotModel(app, slot, signal);
    if (!resolved) return { available: false };
    const reasoning = resolved.configured.capabilities.includes(MODEL_CAPABILITY.REASONING);
    const contextWindow =
      typeof resolved.configured.contextWindow === 'number' && resolved.configured.contextWindow > 0
        ? resolved.configured.contextWindow
        : null;
    return {
      available: true,
      inputModalities:
        supportsChatImageInput(resolved.configured) && app.grantedPermissions.includes('file.load')
          ? ['text', 'image']
          : ['text'],
      reasoning,
      contextWindow,
    };
  }

  async chat(input: {
    app: MiniAppRecord;
    callId: string;
    request: MiniAppAiChatRequest;
    onChunk?: (chunk: MiniAppAiChatChunk) => void;
    signal?: AbortSignal;
  }): Promise<{ ok: true }> {
    const { app, callId, request, onChunk, signal: callerSignal } = input;
    const inputMessages = validateMessages(request.messages);
    const slot: MiniAppModelSlot = request.model === 'quick' ? 'quick' : 'default';

    this.enforceLimits(app.id, callId);

    const controller = new AbortController();
    const appCalls = this.activeCalls.get(app.id) ?? new Map<string, AbortController>();
    appCalls.set(callId, controller);
    this.activeCalls.set(app.id, appCalls);

    const linked = linkAbortSignals(
      callerSignal ? [controller.signal, callerSignal] : [controller.signal],
    );

    let lease: ReturnType<ScreenAwakePort['acquire']> | undefined;
    const releaseLease = () => {
      const active = lease;
      lease = undefined;
      active?.release();
    };

    try {
      linked.signal.throwIfAborted();
      const resolved = await this.resolveSlotModel(app, slot, linked.signal);
      linked.signal.throwIfAborted();
      if (!resolved) {
        throw new MiniAppError(
          'Unavailable',
          'No AI model is configured for this MiniApp model slot.',
        );
      }

      lease = this.deps.screenAwake?.acquire(`miniapp-ai:${app.id}`);

      const messages: ResolvedMessage[] = [];
      let totalBytes = 0;
      for (const { role, content, images } of inputMessages) {
        const message: ResolvedMessage = { role, content };
        if (images?.length) {
          if (!app.grantedPermissions.includes('file.load'))
            throw new MiniAppError('PermissionDenied', 'Image input requires file.load.');
          if (!supportsChatImageInput(resolved.configured))
            throw new MiniAppError('Unavailable', 'The selected model cannot read images.');
          message.images = [];
          for (const name of images) {
            linked.signal.throwIfAborted();
            const bytes = await this.deps.loadImage?.(app.id, name);
            if (!bytes) throw new MiniAppError('Unavailable', 'Private image not found.');
            totalBytes += bytes.length;
            if (totalBytes > MINI_APP_LIMITS.fileMaxSingleBytes)
              throw new MiniAppError('QuotaExceeded', 'Image input exceeds 10 MiB.');
            const mimeType = imageMediaTypeFromHeader(bytes.subarray(0, 128));
            if (!mimeType || !isAiSupportedImageMediaType(mimeType))
              throw new MiniAppError('InvalidArgument', 'Unsupported image format.');
            message.images.push({ mimeType, data: encodeBytesToBase64(bytes) });
          }
        }
        messages.push(message);
      }
      linked.signal.throwIfAborted();
      let lastUser = '';
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role === 'user') {
          lastUser = messages[i]!.content;
          break;
        }
      }
      const systemText = messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n');

      const enableReasoning = request.reasoning === 'on' || request.reasoning === true;

      await this.deps.ai.generateText(
        {
          model: resolved.parsed,
          instructions: systemText,
          text: lastUser,
          messages,
          options: {
            reasoningEffort: enableReasoning ? 'auto' : 'none',
          },
        },
        {
          signal: linked.signal,
          onChunk: (chunk) => {
            if (!linked.signal.aborted) {
              onChunk?.(chunk);
            }
          },
          source: {
            type: 'mini-app',
            id: app.id,
            name: resolveLocalizedText(app.manifest.name, this.deps.locale()) || app.id,
            icon: null,
          },
        },
      );
      return { ok: true };
    } catch (error) {
      if (linked.signal.aborted) {
        throw new MiniAppError('Cancelled', 'AI request was cancelled.');
      }
      if (error instanceof MiniAppError) throw error;
      throw new MiniAppError(
        'Unavailable',
        error instanceof Error && error.message ? error.message : 'AI generation failed.',
        { cause: error },
      );
    } finally {
      linked.dispose();
      releaseLease();
      const current = this.activeCalls.get(app.id);
      if (current?.get(callId) === controller) {
        current.delete(callId);
        if (current.size === 0) this.activeCalls.delete(app.id);
      }
    }
  }

  cancel(appId: string, callId: string): { ok: true } {
    const controller = this.activeCalls.get(appId)?.get(callId);
    controller?.abort();
    return { ok: true };
  }

  cancelAppCalls(appId: string): void {
    const calls = this.activeCalls.get(appId);
    if (!calls) return;
    for (const controller of calls.values()) {
      controller.abort();
    }
    this.activeCalls.delete(appId);
  }

  private enforceLimits(appId: string, callId: string): void {
    if (!callId || callId.length > 128) {
      throw new MiniAppError('InvalidArgument', 'Invalid AI callId.');
    }
    const active = this.activeCalls.get(appId);
    if (active?.has(callId)) throw new MiniAppError('InvalidArgument', 'Duplicate AI callId.');
    if (active && active.size >= MINI_APP_LIMITS.aiConcurrencyLimit) {
      throw new MiniAppError(
        'RateLimited',
        `At most ${MINI_APP_LIMITS.aiConcurrencyLimit} concurrent AI requests are allowed.`,
      );
    }
    const now = this.now();
    const recent = (this.callTimestamps.get(appId) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
    if (recent.length >= MINI_APP_LIMITS.aiRateLimitPerMin) {
      this.callTimestamps.set(appId, recent);
      throw new MiniAppError(
        'RateLimited',
        `AI rate limit (${MINI_APP_LIMITS.aiRateLimitPerMin}/min) exceeded.`,
      );
    }
    recent.push(now);
    this.callTimestamps.set(appId, recent);
  }
}

function validateMessages(raw: unknown): MiniAppAiChatMessage[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new MiniAppError('InvalidArgument', 'ai.chat requires a non-empty messages array.');
  }
  if (raw.length > MINI_APP_LIMITS.aiMaxMessages) {
    throw new MiniAppError(
      'InvalidArgument',
      `ai.chat accepts at most ${MINI_APP_LIMITS.aiMaxMessages} messages.`,
    );
  }
  let totalChars = 0;
  let imageCount = 0;
  const out: MiniAppAiChatMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      throw new MiniAppError('InvalidArgument', 'Each message must be an object.');
    }
    const msg = item as Record<string, unknown>;
    if (msg.role !== 'system' && msg.role !== 'user' && msg.role !== 'assistant') {
      throw new MiniAppError('InvalidArgument', 'Message role must be system, user, or assistant.');
    }
    if (typeof msg.content !== 'string') {
      throw new MiniAppError('InvalidArgument', 'Message content must be a string.');
    }
    totalChars += msg.content.length;
    if (totalChars > MINI_APP_LIMITS.aiMaxTotalChars) {
      throw new MiniAppError(
        'QuotaExceeded',
        `Total prompt text exceeds ${MINI_APP_LIMITS.aiMaxTotalChars} characters.`,
      );
    }
    const { images } = msg;
    if (images !== undefined) {
      if (
        msg.role !== 'user' ||
        !Array.isArray(images) ||
        images.some((name) => typeof name !== 'string' || !name)
      )
        throw new MiniAppError('InvalidArgument', 'Only user messages accept private image names.');
      imageCount += images.length;
      if (imageCount > MINI_APP_LIMITS.fileCountLimit)
        throw new MiniAppError('QuotaExceeded', 'Too many images.');
    }
    out.push({ role: msg.role, content: msg.content, ...(images ? { images } : {}) });
  }
  return out;
}
