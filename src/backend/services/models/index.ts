import type { ModelListResult } from '@cherrystudio/ai-runtime/provider';

import type {
  ChatModelCheckResult,
  CheckModelsHealthInput,
  ModelHealthResult,
  ModelPullResult,
  ModelsModule,
  ReconcileModelsInput,
  ReconcileModelsResult,
} from '@/shared/contracts/models';
import { ModelPullError, ModelPullTimeoutError } from '@/shared/contracts/models';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import { ProviderSetupError } from '@/shared/contracts/providers';
import type { AddModelInput, ModelListQuery } from '@/shared/data/api/schemas/models';
import { createUniqueModelId, type Model, type UniqueModelId } from '@/shared/data/types/model';
import type { ApiKeyEntry, AuthConfig, Provider } from '@/shared/data/types/provider';
import { isTextGenerationModel } from '@/shared/utils/modelPurpose';
import { supportsAnyCloudVoiceModel } from '@/shared/utils/voiceModelSupport';

import { getProviderConfigurationIssue } from '../providers/providerConfiguration';

const defaultPullTimeoutMs = 10_000;
const defaultHealthTimeoutMs = 15_000;

type RemoteModel = Partial<Model>;

type ModelWorkflowData = {
  get(id: UniqueModelId): Promise<Model | null>;
  list(query?: ModelListQuery): Promise<Model[]>;
  reconcile(
    providerId: string,
    input: { toAdd: AddModelInput[]; toRemove: UniqueModelId[] },
    provider: Provider,
  ): Promise<{ added: Model[]; removedIds: UniqueModelId[] }>;
};

type ProviderWorkflowData = {
  get(id: string): Promise<Provider>;
  keys(id: string): Promise<ApiKeyEntry[]>;
  auth(id: string): Promise<AuthConfig | null>;
};

type ModelsAi = {
  listModels(input: {
    providerId: string;
    requestOptions: { signal: AbortSignal };
    throwOnError: true;
  }): Promise<ModelListResult>;
};

export type ModelsModuleDependencies = {
  ai: ModelsAi;
  checkChatModel(
    model: Model,
    options: { apiKeyOverride?: string; signal?: AbortSignal; timeoutMs?: number },
  ): Promise<ChatModelCheckResult>;
  isSystemSupportedModel(provider: Provider, model: Model): boolean;
  materializeRemoteModels(provider: Provider, models: readonly RemoteModel[]): Model[];
  models: ModelWorkflowData;
  providers: ProviderWorkflowData;
  pullTimeoutMs?: number;
  isOAuthSignedIn?(provider: Provider): Promise<boolean>;
};

export function createModelsModule(dependencies: ModelsModuleDependencies): ModelsModule {
  const requireModel = async (id: UniqueModelId): Promise<Model> => {
    const model = await dependencies.models.get(id);
    if (!model) {
      throw new Error(`Model not found: ${id}`);
    }
    return model;
  };

  const runPullRequest = async <T>(
    signal: AbortSignal | undefined,
    request: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    throwIfAborted(signal);

    const controller = new AbortController();
    const timeoutMs = dependencies.pullTimeoutMs ?? defaultPullTimeoutMs;
    const forwardAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', forwardAbort, { once: true });
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        const error = new ModelPullTimeoutError(timeoutMs);
        controller.abort(error);
        reject(error);
      }, timeoutMs);
    });

    try {
      return await Promise.race([request(controller.signal), timeout]);
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
      signal?.removeEventListener('abort', forwardAbort);
    }
  };

  const checkHealth = async (input: CheckModelsHealthInput): Promise<ModelHealthResult[]> => {
    const models = await Promise.all(input.modelIds.map(requireModel));
    if (models.some((model) => model.providerId !== input.providerId)) {
      throw new Error('Model health check must use models from the selected provider');
    }
    const results: ModelHealthResult[] = [];

    for (const [index, model] of models.entries()) {
      throwIfAborted(input.signal);

      let result: ModelHealthResult;
      try {
        const check = await probeChatModel(model, {
          apiKeyOverride: input.apiKey,
          signal: input.signal,
          timeoutMs: input.timeoutMs ?? defaultHealthTimeoutMs,
        });
        throwIfAborted(input.signal);
        result =
          check.status === 'success'
            ? { latency: check.latency, model, status: 'success' }
            : { reason: check.reason, model, status: 'failed' };
      } catch (error) {
        if (input.signal?.aborted) {
          throw error;
        }
        result = { error: errorMessage(error), model, status: 'failed' };
      }

      results[index] = result;
      input.onResult?.(result, index);
    }

    return results;
  };

  const pull = async (providerId: string, signal?: AbortSignal): Promise<ModelPullResult> => {
    const provider = await dependencies.providers.get(providerId);
    if (provider.modelListSource !== 'registry') {
      const [keys, auth] = await Promise.all([
        dependencies.providers.keys(providerId),
        dependencies.providers.auth(providerId),
      ]);
      const issue = getProviderConfigurationIssue(
        provider,
        keys,
        auth,
        await dependencies.isOAuthSignedIn?.(provider),
      );
      if (issue) throw new ProviderSetupError(issue);
    }
    throwIfAborted(signal);
    const [localModels, remoteCatalog] = await runPullRequest(signal, (requestSignal) =>
      Promise.all([
        dependencies.models.list({ providerId }),
        dependencies.ai.listModels({
          providerId,
          requestOptions: { signal: requestSignal },
          throwOnError: true,
        }),
      ]),
    ).catch((error: unknown) => {
      throwIfAborted(signal);
      if (error instanceof ModelPullTimeoutError) throw error;
      throw new ModelPullError(classifyPullFailure(error));
    });
    throwIfAborted(signal);
    const isSupported = (model: Model) =>
      dependencies.isSystemSupportedModel(provider, model) ||
      supportsAnyCloudVoiceModel(provider, model);
    const supportedLocalModels = localModels.filter(isSupported);
    const supportedRemoteModels = dependencies
      .materializeRemoteModels(provider, remoteCatalog.models)
      .filter(isSupported);
    const preview = buildPullPreview(
      providerId,
      remoteCatalog.isComplete ? supportedLocalModels : [],
      supportedRemoteModels,
      localModels,
    );

    if (preview.added.length > 0 || preview.missing.length > 0) {
      return { preview, status: 'changes' };
    }

    return { status: 'up-to-date' };
  };

  const reconcile = async (
    providerId: string,
    input: ReconcileModelsInput,
  ): Promise<ReconcileModelsResult> => {
    const provider = await dependencies.providers.get(providerId);
    const result = await dependencies.models.reconcile(
      providerId,
      {
        // Discovery previews can outlive a background registry update. Resolve defaults again
        // before persistence so stale catalog values do not become user-owned overrides.
        toAdd: dependencies
          .materializeRemoteModels(provider, input.toAdd ?? [])
          .map(modelToAddInput),
        toRemove: [...(input.toRemove ?? [])],
      },
      provider,
    );
    return result;
  };

  const probeChatModel = async (
    model: Model,
    options: Parameters<ModelsModuleDependencies['checkChatModel']>[1],
  ): Promise<ChatModelCheckResult> => {
    throwIfAborted(options.signal);
    const provider = await dependencies.providers.get(model.providerId);
    throwIfAborted(options.signal);
    if (!isTextGenerationModel(model) || !dependencies.isSystemSupportedModel(provider, model)) {
      return { status: 'failed', reason: 'model' };
    }
    return dependencies.checkChatModel(model, options);
  };

  const checkChat: ModelsModule['checkChat'] = async ({ modelId, signal }) => {
    throwIfAborted(signal);
    return probeChatModel(await requireModel(modelId), { signal });
  };

  return { checkChat, checkHealth, pull, reconcile };
}

function buildPullPreview(
  providerId: string,
  localModels: readonly Model[],
  remoteModels: readonly Model[],
  existingModels: readonly Model[] = localModels,
) {
  const getApiModelKey = (model: Model) =>
    createUniqueModelId(model.providerId, model.apiModelId ?? model.modelId);
  const localIds = new Set(existingModels.map((model) => model.id));
  const remoteIds = new Set(remoteModels.map((model) => model.id));
  const localApiModelKeys = new Set(existingModels.map(getApiModelKey));
  const remoteApiModelKeys = new Set(remoteModels.map(getApiModelKey));

  return {
    added: remoteModels.filter(
      (model) => !localIds.has(model.id) && !localApiModelKeys.has(getApiModelKey(model)),
    ),
    missing: localModels.filter(
      (model) =>
        model.providerId === providerId &&
        !remoteIds.has(model.id) &&
        !remoteApiModelKeys.has(getApiModelKey(model)) &&
        model.presetModelId != null &&
        model.presetModelId !== '',
    ),
  };
}

function modelToAddInput(model: Model): AddModelInput {
  return {
    capabilities: model.capabilities.length > 0 ? model.capabilities : undefined,
    contextWindow: model.contextWindow,
    description: model.description,
    endpointTypes: model.endpointTypes,
    group: model.group,
    inputModalities: model.inputModalities,
    isDeprecated: model.isDeprecated,
    isEnabled: model.isEnabled,
    isHidden: model.isHidden,
    maxInputTokens: model.maxInputTokens,
    maxOutputTokens: model.maxOutputTokens,
    modelId: model.modelId,
    name: model.name,
    outputModalities: model.outputModalities,
    ownedBy: model.ownedBy,
    parameters: model.parameters,
    presetModelId: model.presetModelId ?? undefined,
    pricing: model.pricing,
    providerId: model.providerId,
    reasoning: model.reasoning,
    supportsStreaming: model.supportsStreaming,
  };
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw signal.reason ?? new Error('Provider model operation aborted');
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim() ? error.message : String(error);
}

function classifyPullFailure(error: unknown): ModelPullError['reason'] {
  if (error instanceof ProviderAccountError) {
    if (error.reason === 'authorization') return 'authentication';
    if (error.reason === 'network') return 'network';
  }
  if (error && typeof error === 'object') {
    const status = 'statusCode' in error ? error.statusCode : undefined;
    if (status === 401 || status === 403) return 'authentication';
    if (status === 404 || status === 405 || status === 501) return 'unavailable';
    if (status === 429) return 'rate-limited';
    if (typeof status === 'number' && status >= 500) return 'unavailable';
    if ('cause' in error && error.cause && error.cause !== error) {
      const cause = error.cause;
      if (cause instanceof TypeError) return 'network';
    }
  }
  return error instanceof TypeError ? 'network' : 'failed';
}
