import type {
  Currency,
  EndpointType,
  ModelCapability,
  ModelConfig,
  ProviderModelOverride,
  ReasoningSupport,
  ProviderModelReasoningContract,
  ProviderReasoningFormat,
  ReasoningEffort,
  ReasoningFormatType,
  ReasoningWireDialect,
  ReasoningWireProfile,
  ServiceTierRequestControl,
  ServerTool,
} from '@cherrystudio/provider-registry';
import {
  configureOpenAIResponsesSummary,
  deriveLegacyReasoningFields,
  ENDPOINT_TYPE,
  inferReasoningControls,
  inferReasoningMembership,
  inferReasoningOwnedBy,
  isServerToolModelEligible,
  matchVendor,
  MODEL_CAPABILITY,
  normalizeModelId,
  REASONING_EFFORT,
  REASONING_FORMAT_PROFILES,
  selectFormatWire,
  stripVariantQuantDateSuffixes,
} from '@cherrystudio/provider-registry';

import {
  getMobileRegistryLoader,
  type MobileRemoteRegistrySnapshot,
  type MobileRegistryLoader,
  type RemoteRegistryFileName,
} from '@/backend/data/services/mobileRegistryLoader';
import { createUniqueModelId, MODALITY, type Model } from '@/shared/data/types/model';
import type {
  ApiFeatures,
  EndpointConfigs,
  ProviderAuthMethod,
  ProviderModelListSource,
  ProviderWebsites,
} from '@/shared/data/types/provider';
import { isImageGenerationModel } from '@/shared/utils/modelPurpose';
import { projectRealtimeVoiceModel } from '@/shared/utils/voiceModelSupport';

import { projectLegacyApiFeatures } from '../providerRegistryProjection';

const chatReasoningEndpointPriority: EndpointType[] = [
  ENDPOINT_TYPE.OPENAI_RESPONSES,
  ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
  ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
  ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
  ENDPOINT_TYPE.OLLAMA_CHAT,
  ENDPOINT_TYPE.OLLAMA_GENERATE,
  ENDPOINT_TYPE.OPENAI_TEXT_COMPLETIONS,
];

const defaultFormatByEndpoint: Partial<Record<EndpointType, ReasoningFormatType>> = {
  [ENDPOINT_TYPE.ANTHROPIC_MESSAGES]: 'anthropic',
  [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]: 'gemini',
  [ENDPOINT_TYPE.OLLAMA_CHAT]: 'ollama',
  [ENDPOINT_TYPE.OLLAMA_GENERATE]: 'ollama',
  [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: 'openai-chat',
  [ENDPOINT_TYPE.OPENAI_RESPONSES]: 'openai-responses',
  [ENDPOINT_TYPE.OPENAI_TEXT_COMPLETIONS]: 'openai-chat',
};

export type ResolvedReasoningProfile = {
  format: ReasoningFormatType;
  support?: ReasoningSupport;
  wire: ReasoningWireProfile;
};

export type ResolvedServiceTierControl = ServiceTierRequestControl;
type RuntimeServiceTierControl = Pick<ServiceTierRequestControl, 'default' | 'options'>;

export type ProviderDisplayMetadata = {
  apiFeatures?: ApiFeatures;
  authMethods?: ProviderAuthMethod[];
  authOptional?: boolean;
  description?: string;
  fastMode?: { serviceTier?: string; transport: 'openai-priority' };
  modelListSource?: ProviderModelListSource;
  reportedCostCurrency?: Currency;
  websites?: ProviderWebsites;
};

export type ListProviderRegistryModelsOptions = {
  disabled?: boolean;
  presetProviderId?: string | null;
  providerId?: string;
};

export type ModelRegistryLookup = {
  presetModel: ModelConfig | null;
  reasoningProfile: ResolvedReasoningProfile;
  registryOverride: ProviderModelOverride | null;
  serviceTierControl?: ResolvedServiceTierControl;
};

/**
 * Connection facts the reasoning profile depends on. Mobile passes them in
 * explicitly because this service never reads the database.
 */
export type ReasoningProviderContext = {
  defaultChatEndpoint?: EndpointType | null;
  endpointConfigs?: EndpointConfigs;
  id: string;
  presetProviderId?: string | null;
};

function isChatReasoningEndpointType(endpointType: EndpointType): boolean {
  return chatReasoningEndpointPriority.includes(endpointType);
}

function resolveReasoningEndpointType(
  endpointTypes: EndpointType[] | undefined,
  defaultChatEndpoint: EndpointType | undefined,
): EndpointType | undefined {
  const candidates = (endpointTypes ?? []).filter(isChatReasoningEndpointType);

  if (candidates.length === 1) {
    return candidates[0];
  }

  if (defaultChatEndpoint !== undefined && isChatReasoningEndpointType(defaultChatEndpoint)) {
    if (candidates.length === 0 || candidates.includes(defaultChatEndpoint)) {
      return defaultChatEndpoint;
    }
  }

  return chatReasoningEndpointPriority.find((endpointType) => candidates.includes(endpointType));
}

export function resolveReasoningProfileFromRegistry(input: {
  contract?: ProviderModelReasoningContract;
  endpointType: EndpointType | undefined;
  format?: ProviderReasoningFormat;
  reasoningSummary?: boolean;
  wireDialect?: ReasoningWireDialect;
}): ResolvedReasoningProfile {
  const endpointDefault = input.endpointType
    ? defaultFormatByEndpoint[input.endpointType]
    : undefined;
  const format = input.format?.type ?? endpointDefault ?? 'openai-chat';
  const formatDefault = REASONING_FORMAT_PROFILES[format];
  const baseWire =
    input.contract?.wire ??
    input.format?.wire ??
    selectFormatWire(formatDefault, input.wireDialect);
  const wire =
    format === 'openai-responses' && input.reasoningSummary !== undefined
      ? configureOpenAIResponsesSummary(baseWire, input.reasoningSummary)
      : baseWire;
  return {
    format,
    support: input.contract?.support,
    wire,
  };
}

function deriveSelectableEfforts(reasoning: ReasoningSupport, profile: ReasoningWireProfile) {
  if (profile.disabled) return [];
  const effortControl = reasoning.controls?.find((control) => control.kind === 'effort');
  const hasDeclaredControls = reasoning.controls !== undefined;
  const hasBudget = reasoning.controls?.some((control) => control.kind === 'budget') ?? false;
  const hasToggle = reasoning.controls?.some((control) => control.kind === 'toggle') ?? false;

  let intrinsic: ReasoningEffort[];
  if (effortControl?.kind === 'effort') {
    intrinsic = [
      ...effortControl.values,
      ...(hasToggle && !effortControl.values.includes(REASONING_EFFORT.NONE)
        ? [REASONING_EFFORT.NONE]
        : []),
    ];
  } else if (!hasDeclaredControls && reasoning.supportedEfforts?.length) {
    intrinsic = [...reasoning.supportedEfforts];
  } else if (hasBudget) {
    intrinsic = [
      ...(hasToggle ? [REASONING_EFFORT.NONE] : []),
      REASONING_EFFORT.LOW,
      REASONING_EFFORT.MEDIUM,
      REASONING_EFFORT.HIGH,
    ];
  } else if (hasToggle) {
    intrinsic = [REASONING_EFFORT.NONE, REASONING_EFFORT.AUTO];
  } else {
    intrinsic = [];
  }

  return intrinsic.filter((selection) => {
    if (selection === REASONING_EFFORT.NONE) return profile.off !== undefined;
    if (selection === REASONING_EFFORT.AUTO) {
      return profile.auto !== undefined || profile.effort !== undefined;
    }
    return profile.effort !== undefined;
  });
}

function mergeReasoningSupport(
  preset: ReasoningSupport | undefined,
  override: ReasoningSupport | undefined,
): ReasoningSupport | undefined {
  if (!preset && !override) {
    return undefined;
  }

  return {
    controls: override?.controls ?? preset?.controls,
    defaultEffort: override?.defaultEffort ?? preset?.defaultEffort,
    supportedEfforts: override?.supportedEfforts ?? preset?.supportedEfforts,
    thinkingTokenLimits: override?.thinkingTokenLimits ?? preset?.thinkingTokenLimits,
    wireDialect: override?.wireDialect ?? preset?.wireDialect,
  };
}

function projectServiceTierControl(control: ResolvedServiceTierControl): RuntimeServiceTierControl {
  return { default: control.default, options: control.options };
}

export function projectRuntimeReasoning(
  reasoning: ReasoningSupport,
  profile: ReasoningWireProfile,
): NonNullable<Model['reasoning']> {
  return {
    controls: reasoning.controls,
    defaultEffort: reasoning.defaultEffort,
    selectableEfforts: deriveSelectableEfforts(reasoning, profile),
    thinkingTokenLimits: reasoning.thinkingTokenLimits,
  };
}

function normalizeInferenceModelId(modelId: string): string {
  const atIndex = modelId.lastIndexOf('@');
  const withoutGateway = atIndex > 0 ? modelId.slice(0, atIndex) : modelId;
  return /:(?:thinking|nothinking)$/i.test(withoutGateway)
    ? withoutGateway
    : stripVariantQuantDateSuffixes(withoutGateway);
}

export function inferCustomModelReasoning(
  modelId: string,
  profile: ReasoningWireProfile = REASONING_FORMAT_PROFILES['openai-chat'].wire,
  options?: { declaredReasoning?: boolean },
): Model['reasoning'] {
  const inferenceId = normalizeInferenceModelId(modelId);
  if (!options?.declaredReasoning && !inferReasoningMembership(inferenceId)) return undefined;
  const controls = inferReasoningControls(inferenceId);
  if (!controls) return undefined;
  return projectRuntimeReasoning({ controls, ...deriveLegacyReasoningFields(controls) }, profile);
}

export function applyCapabilityOverride(
  base: ModelCapability[],
  override: ProviderModelOverride['capabilities'] | null | undefined,
): ModelCapability[] {
  if (!override) {
    return [...base];
  }

  if (override.force !== undefined) {
    return [...override.force];
  }

  let result = [...base];
  if (override.add?.length) {
    result = Array.from(new Set([...result, ...override.add]));
  }

  if (override.remove?.length) {
    const removeSet = new Set(override.remove);
    result = result.filter((capability) => !removeSet.has(capability));
  }

  return result;
}

export function createCustomModel(
  providerId: string,
  modelId: string,
  profile: ReasoningWireProfile = REASONING_FORMAT_PROFILES['openai-chat'].wire,
  serviceTierControl?: RuntimeServiceTierControl,
): Model {
  const reasoning = inferCustomModelReasoning(modelId, profile);
  return {
    apiModelId: modelId,
    capabilities: [],
    id: createUniqueModelId(providerId, modelId),
    isDeprecated: false,
    isEnabled: true,
    isHidden: false,
    modelId,
    name: modelId,
    ownedBy: inferReasoningOwnedBy(modelId),
    providerId,
    reasoning,
    ...(serviceTierControl ? { requestControls: { serviceTier: serviceTierControl } } : {}),
    supportsStreaming: true,
  };
}

export function synthesizePresetFromOverride(override: ProviderModelOverride): ModelConfig {
  const capabilities = override.capabilities?.force ?? override.capabilities?.add ?? [];

  return {
    capabilities,
    description: override.description,
    family: override.family,
    id: override.modelId,
    imageGeneration: override.imageGeneration,
    inputModalities: override.inputModalities,
    name: override.name ?? override.modelId,
    outputModalities: override.outputModalities,
    ownedBy: override.ownedBy,
    pricing: override.pricing as ModelConfig['pricing'],
  };
}

export function doesOverrideDisallowChatImageInput(
  override: ProviderModelOverride | null | undefined,
): boolean {
  if (!override) return false;
  if (override.inputModalities?.length) {
    return !override.inputModalities.includes(MODALITY.IMAGE);
  }
  const caps = override.capabilities;
  if (!caps) return false;
  if (caps.force !== undefined) {
    return !caps.force.includes(MODEL_CAPABILITY.IMAGE_RECOGNITION);
  }
  return Boolean(caps.remove?.includes(MODEL_CAPABILITY.IMAGE_RECOGNITION));
}

export function enforceDisallowedChatImageInput(
  model: Model,
  override: ProviderModelOverride | null | undefined,
): Model {
  if (
    doesOverrideDisallowChatImageInput(override) &&
    !isImageGenerationModel(model) &&
    !model.capabilities.includes(MODEL_CAPABILITY.IMAGE_RECOGNITION) &&
    model.inputModalities?.includes(MODALITY.IMAGE)
  ) {
    const filtered = model.inputModalities.filter((modality) => modality !== MODALITY.IMAGE);
    return {
      ...model,
      inputModalities: filtered.length ? filtered : [MODALITY.TEXT],
    };
  }
  return model;
}

export function mergePresetModel(
  presetModel: ModelConfig,
  catalogOverride: ProviderModelOverride | null,
  providerId: string,
  profile: ReasoningWireProfile = REASONING_FORMAT_PROFILES['openai-chat'].wire,
  reasoningSupport?: ReasoningSupport,
  serviceTierControl?: RuntimeServiceTierControl,
): Model {
  const apiModelId = catalogOverride?.apiModelId ?? presetModel.id;
  const baseCapabilities = applyCapabilityOverride(
    [...(presetModel.capabilities ?? [])],
    catalogOverride?.capabilities,
  );
  const endpointTypes = catalogOverride?.endpointTypes?.length
    ? [...catalogOverride.endpointTypes]
    : undefined;
  const reasoningSource = reasoningSupport ?? presetModel.reasoning;
  const capabilities = reasoningSupport
    ? Array.from(new Set([...baseCapabilities, MODEL_CAPABILITY.REASONING]))
    : baseCapabilities;
  const mergedPricing = presetModel.pricing
    ? { ...presetModel.pricing, ...catalogOverride?.pricing }
    : catalogOverride?.pricing;
  const pricing =
    mergedPricing?.input && mergedPricing.output
      ? { ...mergedPricing, input: mergedPricing.input, output: mergedPricing.output }
      : undefined;

  const model: Model = {
    apiModelId,
    capabilities,
    contextWindow: catalogOverride?.limits?.contextWindow ?? presetModel.contextWindow,
    description: catalogOverride?.description ?? presetModel.description,
    endpointTypes,
    family: catalogOverride?.family ?? presetModel.family,
    id: createUniqueModelId(providerId, apiModelId),
    imageGeneration: catalogOverride?.imageGeneration ?? presetModel.imageGeneration,
    inputModalities: catalogOverride?.inputModalities ?? presetModel.inputModalities,
    isDeprecated: false,
    isEnabled: !(catalogOverride?.disabled ?? false),
    isHidden: false,
    maxInputTokens: catalogOverride?.limits?.maxInputTokens ?? presetModel.maxInputTokens,
    maxOutputTokens: catalogOverride?.limits?.maxOutputTokens ?? presetModel.maxOutputTokens,
    modelId: presetModel.id,
    name: catalogOverride?.name ?? presetModel.name ?? presetModel.id,
    outputModalities: catalogOverride?.outputModalities ?? presetModel.outputModalities,
    ownedBy: catalogOverride?.ownedBy ?? presetModel.ownedBy,
    parameterSupport: (catalogOverride?.parameterSupport ??
      presetModel.parameterSupport) as Model['parameterSupport'],
    presetModelId: presetModel.id,
    pricing,
    providerId,
    reasoning: reasoningSource ? projectRuntimeReasoning(reasoningSource, profile) : undefined,
    ...(serviceTierControl ? { requestControls: { serviceTier: serviceTierControl } } : {}),
    replaceWith: catalogOverride?.replaceWith
      ? createUniqueModelId(providerId, catalogOverride.replaceWith)
      : undefined,
    supportsStreaming: true,
    ...(catalogOverride?.supportsFastMode ? { supportsFastMode: true } : {}),
  };
  return catalogOverride?.inputModalities === undefined
    ? enforceDisallowedChatImageInput(model, catalogOverride)
    : model;
}

export class ProviderRegistryService {
  constructor(private readonly loader: MobileRegistryLoader = getMobileRegistryLoader()) {}

  clearCache() {
    this.loader.invalidate();
  }

  getProvidersVersion() {
    return this.loader.getProvidersVersion();
  }

  getProviderModelsVersion() {
    return this.loader.getProviderModelsVersion();
  }

  getCatalogVersion(file: RemoteRegistryFileName): string | undefined {
    return file === 'models.json'
      ? this.loader.getModelsVersion()
      : this.loader.getProviderModelsVersion();
  }

  assertReady(): void {
    this.loader.assertReady();
  }

  isReady(): boolean {
    return this.loader.isReady();
  }

  parseRemoteSnapshot(input: { models: unknown; providerModels: unknown }) {
    return this.loader.parseRemoteSnapshot(input);
  }

  hydrateCachedSnapshot(
    input: unknown,
    expectedVersions: { modelsVersion: string; providerModelsVersion: string },
  ): MobileRemoteRegistrySnapshot | null {
    return this.loader.hydrateCachedSnapshot(input, expectedVersions);
  }

  installRemoteSnapshot(snapshot: MobileRemoteRegistrySnapshot): void {
    this.loader.installRemoteSnapshot(snapshot);
  }

  clearRemoteSnapshot(): void {
    this.loader.clearRemoteSnapshot();
  }

  loadProviders() {
    return this.loader.loadProviders();
  }

  isRegistryProvider(providerId: string): boolean {
    return this.loader.findProvider(providerId) !== null;
  }

  isProviderExcluded(providerId: string): boolean {
    return this.loader.isProviderExcluded(providerId);
  }

  getExcludedProviderIds(): readonly string[] {
    return this.loader.getExcludedProviderIds();
  }

  isProviderExcludedFromCatalog(providerId: string): boolean {
    return this.loader.isProviderExcludedFromCatalog(providerId);
  }

  getProviderDisplayMetadata(
    providerId: string,
    presetProviderId?: string,
  ): ProviderDisplayMetadata {
    const provider =
      this.loader.findProvider(providerId) ??
      (presetProviderId ? this.loader.findProvider(presetProviderId) : undefined);

    return {
      apiFeatures: provider ? (projectLegacyApiFeatures(provider) ?? undefined) : undefined,
      authMethods: provider?.authMethods,
      authOptional: provider?.authOptional,
      description: provider?.description,
      // Presets may declare transports mobile has no runtime for (claude-code);
      // only the one the AI layer implements passes through.
      fastMode:
        provider?.fastMode?.transport === 'openai-priority'
          ? {
              transport: 'openai-priority',
              ...(provider.fastMode.serviceTier
                ? { serviceTier: provider.fastMode.serviceTier }
                : {}),
            }
          : undefined,
      modelListSource: provider?.modelListSource,
      reportedCostCurrency: provider?.reportedCostCurrency,
      websites: provider?.metadata?.website,
    };
  }

  private findProfileProvider(context: Pick<ReasoningProviderContext, 'id' | 'presetProviderId'>) {
    if (context.presetProviderId === null) {
      return undefined;
    }

    return (
      this.loader.findProvider(context.id) ??
      (context.presetProviderId ? this.loader.findProvider(context.presetProviderId) : null) ??
      undefined
    );
  }

  resolvePresetEndpointBaseUrl(
    provider: Pick<ReasoningProviderContext, 'id' | 'presetProviderId'>,
    endpointType: EndpointType,
  ): { presetId: string; baseUrl: string } | undefined {
    const preset = this.findProfileProvider(provider);
    const baseUrl = preset?.endpointConfigs?.[endpointType]?.baseUrl;
    return preset && baseUrl ? { presetId: preset.id, baseUrl } : undefined;
  }

  /** Native tool facts stay in the trusted bundled catalog, never unsigned model data. */
  resolveServerTools(
    provider: Pick<ReasoningProviderContext, 'id' | 'presetProviderId'>,
    wireModelId: string,
    endpointType: EndpointType,
  ): readonly ServerTool[] {
    const preset = this.findProfileProvider(provider);
    if (!preset) return [];
    return preset.serverTools.flatMap((tool) => {
      if (tool.endpointTypes?.length && !tool.endpointTypes.includes(endpointType)) return [];
      // A host passes a tool through for the vendor families it names.
      const vendor = tool.vendors?.length ? matchVendor(normalizeModelId(wireModelId)) : undefined;
      if (tool.vendors?.length && !(vendor && tool.vendors.includes(vendor))) return [];
      // Mobile's catalog above owns DeepSeek's corrected search endpoint; the shared
      // catalog still owns its model membership, but declares the wrong endpoint.
      const eligibilityEndpointType =
        preset.id === 'deepseek' && tool.id === 'web-search' ? undefined : endpointType;
      return tool.modelScope === 'all-chat-models' ||
        isServerToolModelEligible(wireModelId, preset.id, tool.id, eligibilityEndpointType)
        ? [tool.id]
        : [];
    });
  }

  /**
   * Resolve the endpoint-projected reasoning profile for one registry model.
   * Wire details stay in registry memory and never reach persisted rows.
   */
  private resolveProfileForModelData(
    context: ReasoningProviderContext,
    presetModel: ModelConfig | null,
    registryOverride: ProviderModelOverride | null,
    fallbackModelId: string,
  ): ResolvedReasoningProfile {
    const profileProvider = this.findProfileProvider(context);
    const endpointType = resolveReasoningEndpointType(
      registryOverride?.endpointTypes,
      context.defaultChatEndpoint ?? profileProvider?.defaultChatEndpoint ?? undefined,
    );
    const contract = endpointType
      ? (
          registryOverride?.reasoningContracts as
            | Partial<Record<EndpointType, ProviderModelReasoningContract>>
            | undefined
        )?.[endpointType]
      : undefined;
    const inferenceId = normalizeInferenceModelId(fallbackModelId);
    const inferredControls =
      presetModel?.reasoning || contract?.support || !inferReasoningMembership(inferenceId)
        ? undefined
        : inferReasoningControls(inferenceId);
    const support =
      mergeReasoningSupport(presetModel?.reasoning, contract?.support) ??
      (inferredControls ? { controls: inferredControls } : undefined);

    return {
      ...resolveReasoningProfileFromRegistry({
        contract,
        endpointType,
        format: endpointType
          ? profileProvider?.endpointConfigs?.[endpointType]?.reasoningFormat
          : undefined,
        reasoningSummary: endpointType
          ? (context.endpointConfigs?.[endpointType]?.dialect?.reasoningSummary ??
            profileProvider?.endpointConfigs?.[endpointType]?.dialect?.reasoningSummary)
          : undefined,
        wireDialect: support?.wireDialect,
      }),
      support,
    };
  }

  private resolveServiceTierControlForModelData(
    context: ReasoningProviderContext,
    registryOverride: ProviderModelOverride | null,
    serviceTierEndpoint?: EndpointType,
  ): ResolvedServiceTierControl | undefined {
    const profileProvider = this.findProfileProvider(context);
    const endpointType =
      serviceTierEndpoint ??
      resolveReasoningEndpointType(
        registryOverride?.endpointTypes,
        context.defaultChatEndpoint ?? profileProvider?.defaultChatEndpoint ?? undefined,
      );
    const endpointControl = endpointType
      ? profileProvider?.endpointConfigs?.[endpointType]?.requestControls?.serviceTier
      : undefined;
    if (!endpointControl) {
      return undefined;
    }

    return {
      default: endpointControl.default,
      options: registryOverride?.requestControls?.serviceTier?.options ?? endpointControl.options,
      wire: endpointControl.wire,
    };
  }

  /** Resolve the backend-only wire profile for one already materialized request model. */
  resolveReasoningProfile(
    provider: ReasoningProviderContext,
    model: Model,
    endpointType?: EndpointType,
  ): ResolvedReasoningProfile {
    const profileProvider = this.findProfileProvider(provider);
    const effectiveEndpoint =
      endpointType ??
      resolveReasoningEndpointType(model.endpointTypes, provider.defaultChatEndpoint ?? undefined);
    const providerIds = Array.from(
      new Set(
        [provider.id, profileProvider?.id, provider.presetProviderId].filter(
          (value): value is string => Boolean(value),
        ),
      ),
    );
    const modelIds = Array.from(
      new Set(
        [model.apiModelId, model.presetModelId].filter((value): value is string => Boolean(value)),
      ),
    );
    let contract: ProviderModelReasoningContract | undefined;
    let matchedOverride: ProviderModelOverride | null = null;

    for (const providerId of providerIds) {
      for (const modelId of modelIds) {
        const candidate = this.loader.findOverride(providerId, modelId);
        contract = effectiveEndpoint
          ? (
              candidate?.reasoningContracts as
                | Partial<Record<EndpointType, ProviderModelReasoningContract>>
                | undefined
            )?.[effectiveEndpoint]
          : undefined;
        if (contract) matchedOverride = candidate;
        if (contract) break;
      }
      if (contract) break;
    }

    const presetReasoning = this.loader.findModel(
      matchedOverride?.modelId ?? model.presetModelId ?? '',
    )?.reasoning;
    const materializedReasoning = model.reasoning
      ? {
          ...model.reasoning,
          supportedEfforts: model.reasoning.supportedEfforts ?? model.reasoning.selectableEfforts,
        }
      : undefined;
    const support = mergeReasoningSupport(
      presetReasoning ?? materializedReasoning,
      contract?.support,
    );
    const wireDialect =
      support?.wireDialect ?? this.loader.findModel(model.apiModelId ?? '')?.reasoning?.wireDialect;
    const resolved = resolveReasoningProfileFromRegistry({
      contract,
      endpointType: effectiveEndpoint,
      format: effectiveEndpoint
        ? profileProvider?.endpointConfigs?.[effectiveEndpoint]?.reasoningFormat
        : undefined,
      reasoningSummary: effectiveEndpoint
        ? (provider.endpointConfigs?.[effectiveEndpoint]?.dialect?.reasoningSummary ??
          profileProvider?.endpointConfigs?.[effectiveEndpoint]?.dialect?.reasoningSummary)
        : undefined,
      wireDialect,
    });

    return {
      ...resolved,
      support,
    };
  }

  lookupModel(
    providerId: string,
    modelId: string,
    providerConfig?: Omit<ReasoningProviderContext, 'id'>,
    serviceTierEndpoint?: EndpointType,
  ): ModelRegistryLookup {
    const sourceProviderId =
      this.loader.findProvider(providerId)?.id ?? providerConfig?.presetProviderId ?? providerId;
    const registryOverride = this.loader.findOverride(sourceProviderId, modelId);
    const presetModel =
      this.loader.findModel(registryOverride?.modelId ?? modelId) ??
      (registryOverride ? synthesizePresetFromOverride(registryOverride) : null);

    return {
      presetModel,
      reasoningProfile: this.resolveProfileForModelData(
        { ...providerConfig, id: providerId },
        presetModel,
        registryOverride,
        modelId,
      ),
      registryOverride,
      serviceTierControl: this.resolveServiceTierControlForModelData(
        { ...providerConfig, id: providerId },
        registryOverride,
        serviceTierEndpoint,
      ),
    };
  }

  resolveModels(
    providerId: string,
    modelIds: string[],
    providerConfig?: Omit<ReasoningProviderContext, 'id'>,
  ): Model[] {
    const results: Model[] = [];
    const seen = new Set<string>();

    for (const modelId of modelIds) {
      if (!modelId || seen.has(modelId)) {
        continue;
      }
      seen.add(modelId);

      const { presetModel, registryOverride, reasoningProfile, serviceTierControl } =
        this.lookupModel(providerId, modelId, providerConfig);

      if (!presetModel) {
        results.push(
          createCustomModel(
            providerId,
            modelId,
            reasoningProfile.wire,
            serviceTierControl ? projectServiceTierControl(serviceTierControl) : undefined,
          ),
        );
        continue;
      }

      const model = mergePresetModel(
        presetModel,
        registryOverride,
        providerId,
        reasoningProfile.wire,
        reasoningProfile.support,
        serviceTierControl ? projectServiceTierControl(serviceTierControl) : undefined,
      );
      const apiModelId = registryOverride?.apiModelId ?? modelId;
      results.push(
        projectRealtimeVoiceModel(
          {
            ...model,
            apiModelId,
            id: createUniqueModelId(providerId, apiModelId),
            presetModelId: presetModel.id,
          },
          providerConfig?.presetProviderId ?? providerId,
        ),
      );
    }

    return results;
  }

  listProviderRegistryModels(options: ListProviderRegistryModelsOptions = {}): Model[] {
    const targetProviderId = options.providerId;
    const sourceProviderId = targetProviderId
      ? (this.loader.findProvider(targetProviderId)?.id ?? options.presetProviderId)
      : undefined;
    if (targetProviderId && !sourceProviderId) {
      return [];
    }

    const overrides = sourceProviderId
      ? this.loader.getOverridesForProvider(sourceProviderId)
      : this.loader.loadProviderModels();
    const includeDisabled = options.disabled ?? false;
    const results: Model[] = [];

    for (const override of overrides) {
      if ((override.disabled ?? false) !== includeDisabled) {
        continue;
      }

      const presetModel =
        this.loader.findModel(override.modelId) ?? synthesizePresetFromOverride(override);
      const providerId = targetProviderId ?? override.providerId;
      const provider = this.loader.findProvider(sourceProviderId ?? override.providerId);
      const reasoningProfile = this.resolveProfileForModelData(
        {
          defaultChatEndpoint: provider?.defaultChatEndpoint,
          id: providerId,
          presetProviderId: sourceProviderId ?? provider?.presetProviderId,
        },
        presetModel,
        override,
        override.apiModelId ?? override.modelId,
      );
      const serviceTierControl = this.resolveServiceTierControlForModelData(
        {
          defaultChatEndpoint: provider?.defaultChatEndpoint,
          id: providerId,
          presetProviderId: sourceProviderId ?? provider?.presetProviderId,
        },
        override,
      );
      const model = mergePresetModel(
        presetModel,
        override,
        providerId,
        reasoningProfile.wire,
        reasoningProfile.support,
        serviceTierControl ? projectServiceTierControl(serviceTierControl) : undefined,
      );
      const apiModelId = model.apiModelId ?? override.apiModelId ?? override.modelId;
      results.push(
        projectRealtimeVoiceModel(
          {
            ...model,
            apiModelId,
            id: createUniqueModelId(providerId, apiModelId),
            modelId: apiModelId,
            presetModelId: presetModel.id,
            providerId,
          },
          sourceProviderId ?? override.providerId,
        ),
      );
    }

    return results;
  }

  getImageGenerationSupport(providerId: string, modelId: string): Model['imageGeneration'] | null {
    const { presetModel, registryOverride } = this.lookupModel(providerId, modelId);
    return registryOverride?.imageGeneration ?? presetModel?.imageGeneration ?? null;
  }
}

export const providerRegistryService = new ProviderRegistryService();
