import { getVertexImageModelMetadata, isVertexProvider } from '@cherrystudio/ai-runtime/provider';
import { normalizeModelId } from '@cherrystudio/provider-registry';
import { and, asc, eq, getTableColumns, inArray, type SQL, sql } from 'drizzle-orm';

import { application } from '@/backend/core/application/Application';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { Database } from '@/backend/data/db/DbService';
import {
  createSqliteRowDecoder,
  readSqliteRows,
  sqliteSelection,
} from '@/backend/data/db/readSqliteRows';
import { agentSessionTable, agentTable, monotonicUpdateTimestamp } from '@/backend/data/db/schemas';
import type { InsertUserModelRow, UserModelRow } from '@/backend/data/db/schemas/userModel';
import { userModelTable } from '@/backend/data/db/schemas/userModel';
import { userProviderTable } from '@/backend/data/db/schemas/userProvider';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { DataApiErrorFactory, ErrorCode } from '@/shared/data/api/errors';
import type { OrderRequest } from '@/shared/data/api/schemas/endpointHelpers';
import type {
  CreateModelDto,
  ModelListQuery,
  UpdateModelDto,
} from '@/shared/data/api/schemas/models';
import {
  createUniqueModelId,
  type EndpointType,
  type Model,
  MODALITY,
  MODEL_CAPABILITY,
  parseUniqueModelId,
  REASONING_EFFORT,
  type ReasoningEffort,
  type UniqueModelId,
} from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import { deepEqual } from '@/shared/utils/deepEqual';
import { reconcileImageInputFields } from '@/shared/utils/modelCapabilities';

import { assertUserOwnedProvider, guardMethods, providerSettingsChecks } from './managedResources';
import { assertCustomProviderModelEndpointTypes } from './providerModelEndpointIntegrity';
import {
  createCustomModel,
  type ModelRegistryLookup,
  mergePresetModel,
  providerRegistryService,
} from './ProviderRegistryService';
import { applyScopedMoves, insertManyWithOrderKey, insertWithOrderKey } from './utils/orderKey';

const sqliteBatchSize = 500;
const sqliteMaxVariables = 999;
const userModelGeneratedVariablesPerRow = 3;
const modelInUseAsDefaultReason = 'model is in use as the default model';

// Released catalogs stored these preset keys as request IDs. Keep their database identities
// stable, including when the saved catalog predates the corrected apiModelId declarations.
const LEGACY_MIMO_API_MODEL_IDS = new Map([
  ['mimo-v2-5', 'mimo-v2.5'],
  ['mimo-v2-5-pro', 'mimo-v2.5-pro'],
  ['mimo-v2-5-pro-ultraspeed', 'mimo-v2.5-pro-ultraspeed'],
  ['mimo-v2-6-flash', 'mimo-v2.6-flash'],
  ['mimo-v2-6-pro', 'mimo-v2.6-pro'],
  ['mimo-v2-6-pro-ultraspeed', 'mimo-v2.6-pro-ultraspeed'],
]);

export type CreateModelInput = {
  capabilities?: InsertUserModelRow['capabilities'];
  contextWindow?: number | null;
  description?: string | null;
  endpointTypes?: InsertUserModelRow['endpointTypes'];
  group?: string | null;
  inputModalities?: InsertUserModelRow['inputModalities'];
  isDeprecated?: boolean;
  isEnabled?: boolean;
  isHidden?: boolean;
  maxInputTokens?: number | null;
  maxOutputTokens?: number | null;
  modelId: string;
  name?: string | null;
  outputModalities?: InsertUserModelRow['outputModalities'];
  ownedBy?: string | null;
  parameters?: InsertUserModelRow['parameters'];
  presetModelId?: string | null;
  pricing?: InsertUserModelRow['pricing'];
  providerId: string;
  reasoning?: InsertUserModelRow['reasoning'];
  registryData?: ModelRegistryLookup;
  supportsStreaming?: boolean;
};

export type ReconcileProviderModelsInput = {
  toAdd?: CreateModelInput[];
  toRemove?: string[];
};

export type ReconcileProviderModelsResult = {
  added: Model[];
  removedIds: string[];
};

export type ModelInputWithoutOrderKey = Omit<InsertUserModelRow, 'orderKey'>;
type UpdateField = keyof UpdateModelDto;
type ModelProviderConfig = {
  authType?: Provider['authType'] | null;
  defaultChatEndpoint?: EndpointType | null;
  presetProviderId?: string | null;
};

const modelSelection = sqliteSelection(getTableColumns(userModelTable));
const decodeModelRow = createSqliteRowDecoder(userModelTable);
const providerConfigColumns = {
  authType: sql<
    Provider['authType'] | null
  >`json_extract(${userProviderTable.authConfig}, '$.type')`,
  providerId: userProviderTable.providerId,
  presetProviderId: userProviderTable.presetProviderId,
  defaultChatEndpoint: userProviderTable.defaultChatEndpoint,
};
const providerConfigSelection = sqliteSelection(providerConfigColumns);

export const UPDATE_MODEL_FIELD_MAP: (UpdateField | [UpdateField, keyof InsertUserModelRow])[] = [
  'name',
  'description',
  'group',
  'capabilities',
  'inputModalities',
  'outputModalities',
  'endpointTypes',
  ['parameterSupport', 'parameters'],
  'supportsStreaming',
  'contextWindow',
  'maxInputTokens',
  'maxOutputTokens',
  'pricing',
  'isEnabled',
  'isHidden',
  'isDeprecated',
  'notes',
];

const presetDeltaFields = new Set<keyof InsertUserModelRow>([
  'name',
  'description',
  'group',
  'capabilities',
  'inputModalities',
  'outputModalities',
  'endpointTypes',
  'contextWindow',
  'maxInputTokens',
  'maxOutputTokens',
  'supportsStreaming',
  'parameters',
  'pricing',
]);

const GPT_6_3_ASTRA_MODEL_ID_PATTERN = /^gpt-6-3-astra(?:$|-)/;

const STALE_GPT6_ASTRA_EFFORTS: readonly ReasoningEffort[] = [
  REASONING_EFFORT.NONE,
  REASONING_EFFORT.LOW,
  REASONING_EFFORT.MEDIUM,
  REASONING_EFFORT.HIGH,
  REASONING_EFFORT.XHIGH,
  REASONING_EFFORT.MAX,
];

function extractEffortControlValues(
  reasoning: NonNullable<UserModelRow['reasoning']> | Model['reasoning'] | undefined | null,
): readonly ReasoningEffort[] | undefined {
  if (!reasoning?.controls || reasoning.controls.length !== 1) {
    return undefined;
  }
  const [control] = reasoning.controls;
  return control?.kind === 'effort' ? control.values : undefined;
}

function isExactEffortList(
  efforts: readonly ReasoningEffort[] | undefined,
  expected: readonly ReasoningEffort[],
): boolean {
  return (
    efforts !== undefined &&
    efforts.length === expected.length &&
    expected.every((effort, index) => efforts[index] === effort)
  );
}

/**
 * Detect `gpt-6.3-astra` rows persisted under `@cherrystudio/provider-registry@0.10.2` where generic
 * `^gpt-6` fallback saved `['none', 'low', 'medium', 'high', 'xhigh', 'max']`.
 */
function shouldRefreshStaleNoneReasoning(
  modelId: string,
  stored: NonNullable<UserModelRow['reasoning']>,
  fresh: Model['reasoning'] | undefined,
): boolean {
  if (!GPT_6_3_ASTRA_MODEL_ID_PATTERN.test(normalizeModelId(modelId))) {
    return false;
  }
  const freshValues = extractEffortControlValues(fresh);
  const storedValues = extractEffortControlValues(stored);
  if (!freshValues?.length || !storedValues || freshValues.includes(REASONING_EFFORT.NONE)) {
    return false;
  }
  if (!isExactEffortList(storedValues, STALE_GPT6_ASTRA_EFFORTS)) {
    return false;
  }
  const storedEfforts = stored.selectableEfforts ?? stored.supportedEfforts;
  if (storedEfforts !== undefined && !isExactEffortList(storedEfforts, STALE_GPT6_ASTRA_EFFORTS)) {
    return false;
  }
  if (
    stored.selectableEfforts !== undefined &&
    stored.supportedEfforts !== undefined &&
    !isExactEffortList(stored.supportedEfforts, STALE_GPT6_ASTRA_EFFORTS)
  ) {
    return false;
  }
  return true;
}

function applyStoredFields(
  baseline: Model,
  row: UserModelRow,
  apiModelId: string,
  freshReasoning?: Model['reasoning'],
): Model {
  const refreshStaleReasoning =
    row.presetModelId === null &&
    row.reasoning !== null &&
    shouldRefreshStaleNoneReasoning(row.modelId, row.reasoning, freshReasoning);
  const preservedDefaultEffort =
    refreshStaleReasoning &&
    row.reasoning?.defaultEffort !== undefined &&
    row.reasoning.defaultEffort !== REASONING_EFFORT.NONE &&
    extractEffortControlValues(freshReasoning)?.includes(row.reasoning.defaultEffort)
      ? row.reasoning.defaultEffort
      : undefined;
  const reasoning = refreshStaleReasoning
    ? freshReasoning && preservedDefaultEffort
      ? { ...freshReasoning, defaultEffort: preservedDefaultEffort }
      : freshReasoning
    : row.reasoning
      ? {
          ...row.reasoning,
          selectableEfforts:
            row.reasoning.selectableEfforts ?? row.reasoning.supportedEfforts ?? [],
        }
      : baseline.reasoning;

  return {
    ...baseline,
    apiModelId,
    ...(row.capabilities !== null ? { capabilities: row.capabilities } : {}),
    ...(row.contextWindow !== null ? { contextWindow: row.contextWindow } : {}),
    ...(row.description !== null ? { description: row.description } : {}),
    ...(row.endpointTypes !== null ? { endpointTypes: row.endpointTypes } : {}),
    ...(row.group !== null ? { group: row.group } : {}),
    id: createUniqueModelId(row.providerId, row.modelId),
    ...(row.inputModalities !== null &&
    (row.inputModalitiesExplicit || row.inputModalities.length > 0)
      ? { inputModalities: row.inputModalities }
      : {}),
    isDeprecated: row.isDeprecated,
    isEnabled: row.isEnabled,
    isHidden: row.isHidden,
    ...(row.maxInputTokens !== null ? { maxInputTokens: row.maxInputTokens } : {}),
    ...(row.maxOutputTokens !== null ? { maxOutputTokens: row.maxOutputTokens } : {}),
    modelId: row.modelId,
    ...(row.name !== null ? { name: row.name } : {}),
    ...(row.notes !== null ? { notes: row.notes } : {}),
    ...(row.outputModalities !== null ? { outputModalities: row.outputModalities } : {}),
    ...(row.parameters !== null
      ? {
          parameterSupport: row.parameters as Model['parameterSupport'],
          parameters: row.parameters,
        }
      : {}),
    presetModelId: row.presetModelId,
    ...(row.pricing !== null ? { pricing: row.pricing } : {}),
    providerId: row.providerId,
    ...(reasoning ? { reasoning } : {}),
    ...(row.supportsStreaming !== null ? { supportsStreaming: row.supportsStreaming } : {}),
  };
}

function lookupStoredModel(
  row: UserModelRow,
  providerConfig?: ModelProviderConfig,
): ModelRegistryLookup {
  let registryData = providerRegistryService.lookupModel(
    row.providerId,
    row.modelId,
    providerConfig,
  );
  if (!registryData.presetModel && row.presetModelId) {
    registryData = providerRegistryService.lookupModel(
      row.providerId,
      row.presetModelId,
      providerConfig,
    );
  }
  return registryData;
}

function resolveLegacyMimoApiModelId(
  row: UserModelRow,
  providerConfig?: ModelProviderConfig,
): string | undefined {
  return row.presetModelId === row.modelId &&
    (row.providerId === 'mimo' || providerConfig?.presetProviderId === 'mimo')
    ? LEGACY_MIMO_API_MODEL_IDS.get(row.modelId)
    : undefined;
}

function reconcileStoredImageInput(model: Model, row: UserModelRow): Model {
  const explicitlyDisabled =
    row.inputModalitiesExplicit &&
    (row.inputModalities !== null
      ? !row.inputModalities.includes(MODALITY.IMAGE)
      : row.capabilitiesExplicit &&
        row.capabilities !== null &&
        !row.capabilities.includes(MODEL_CAPABILITY.IMAGE_RECOGNITION));
  return reconcileImageInputFields(model, { explicitlyDisabled });
}

function materializeStoredModel(row: UserModelRow, providerConfig?: ModelProviderConfig): Model {
  const baseline = createCustomModel(row.providerId, row.modelId);
  const legacyMimoApiModelId = resolveLegacyMimoApiModelId(row, providerConfig);
  const model = projectVertexImageModel(
    applyStoredFields(baseline, row, legacyMimoApiModelId ?? row.modelId, baseline.reasoning),
    providerConfig,
  );
  return reconcileStoredImageInput(model, row);
}

function projectVertexImageModel(model: Model, providerConfig?: ModelProviderConfig): Model {
  if (model.outputModalities?.length && !model.outputModalities.includes(MODALITY.IMAGE))
    return model;
  if (
    !isVertexProvider({
      id: model.providerId,
      authType: providerConfig?.authType ?? undefined,
      presetProviderId: providerConfig?.presetProviderId ?? undefined,
    })
  )
    return model;
  const metadata = getVertexImageModelMetadata(model.apiModelId ?? model.modelId, model);
  return metadata ? { ...model, ...metadata } : model;
}

function enrichModelFromRegistry(row: UserModelRow, providerConfig?: ModelProviderConfig): Model {
  const registryData = lookupStoredModel(row, providerConfig);

  const registryBaseline = registryData.presetModel
    ? mergePresetModel(
        registryData.presetModel,
        registryData.registryOverride,
        row.providerId,
        registryData.reasoningProfile.wire,
        registryData.reasoningProfile.support,
        registryData.serviceTierControl,
      )
    : undefined;
  const baseline = row.presetModelId
    ? (registryBaseline ?? createCustomModel(row.providerId, row.modelId))
    : createCustomModel(row.providerId, row.modelId);
  const legacyMimoApiModelId = resolveLegacyMimoApiModelId(row, providerConfig);
  const freshReasoning = registryBaseline?.reasoning ?? baseline.reasoning;
  let model = projectVertexImageModel(
    applyStoredFields(
      baseline,
      row,
      legacyMimoApiModelId
        ? (registryData.registryOverride?.apiModelId ?? legacyMimoApiModelId)
        : row.modelId,
      freshReasoning,
    ),
    providerConfig,
  );

  if (!row.presetModelId && registryBaseline) {
    model = {
      ...model,
      ...(registryBaseline.capabilities.length > 0 &&
      !row.capabilitiesExplicit &&
      !model.capabilities.length
        ? { capabilities: registryBaseline.capabilities }
        : {}),
      ...(registryBaseline.imageGeneration
        ? { imageGeneration: registryBaseline.imageGeneration }
        : {}),
      ...(registryBaseline.ownedBy ? { ownedBy: registryBaseline.ownedBy } : {}),
      ...(registryBaseline.reasoning && !row.reasoning
        ? { reasoning: registryBaseline.reasoning }
        : {}),
      ...(registryBaseline.supportsFastMode ? { supportsFastMode: true } : {}),
    };
  }

  return reconcileStoredImageInput(model, row);
}

function customInputToInsert(input: CreateModelInput): ModelInputWithoutOrderKey {
  return {
    capabilities: input.capabilities ?? [],
    capabilitiesExplicit: input.capabilities !== undefined,
    contextWindow: input.contextWindow ?? null,
    description: input.description ?? null,
    endpointTypes: input.endpointTypes ?? null,
    group: input.group ?? null,
    id: createUniqueModelId(input.providerId, input.modelId),
    inputModalities: input.inputModalities ?? null,
    inputModalitiesExplicit: input.inputModalities !== undefined,
    isDeprecated: input.isDeprecated ?? false,
    isEnabled: input.isEnabled ?? true,
    isHidden: input.isHidden ?? false,
    maxInputTokens: input.maxInputTokens ?? null,
    maxOutputTokens: input.maxOutputTokens ?? null,
    modelId: input.modelId,
    name: input.name ?? input.modelId,
    notes: null,
    outputModalities: input.outputModalities ?? null,
    parameters: input.parameters ?? null,
    presetModelId: null,
    pricing: input.pricing ?? null,
    providerId: input.providerId,
    reasoning: input.reasoning ?? null,
    supportsStreaming: input.supportsStreaming ?? true,
  };
}

function presetDeltaToInsert(
  input: CreateModelInput,
  baseline: Model,
  presetModelId: string,
): ModelInputWithoutOrderKey {
  const delta = <TValue>(value: TValue | null | undefined, inherited: TValue | undefined) =>
    value !== undefined && !deepEqual(value, inherited) ? (value ?? null) : null;

  return {
    capabilities: delta(input.capabilities, baseline.capabilities),
    capabilitiesExplicit:
      input.capabilities !== undefined && !deepEqual(input.capabilities, baseline.capabilities),
    contextWindow: delta(input.contextWindow, baseline.contextWindow),
    description: delta(input.description, baseline.description),
    endpointTypes: delta(input.endpointTypes, baseline.endpointTypes),
    group: delta(input.group, baseline.group),
    id: createUniqueModelId(input.providerId, input.modelId),
    inputModalities: delta(input.inputModalities, baseline.inputModalities),
    inputModalitiesExplicit:
      input.inputModalities !== undefined &&
      !deepEqual(input.inputModalities, baseline.inputModalities),
    isDeprecated: input.isDeprecated ?? baseline.isDeprecated ?? false,
    isEnabled: input.isEnabled ?? baseline.isEnabled,
    isHidden: input.isHidden ?? baseline.isHidden,
    maxInputTokens: delta(input.maxInputTokens, baseline.maxInputTokens),
    maxOutputTokens: delta(input.maxOutputTokens, baseline.maxOutputTokens),
    modelId: input.modelId,
    name: delta(input.name, baseline.name),
    notes: null,
    outputModalities: delta(input.outputModalities, baseline.outputModalities),
    parameters: delta(
      input.parameters,
      baseline.parameterSupport as CreateModelInput['parameters'],
    ),
    presetModelId,
    pricing: delta(input.pricing, baseline.pricing),
    providerId: input.providerId,
    reasoning: null,
    supportsStreaming: delta(input.supportsStreaming, baseline.supportsStreaming),
  };
}

export function buildModelInsertValues(input: CreateModelInput): ModelInputWithoutOrderKey {
  if (!input.registryData?.presetModel) {
    return customInputToInsert(input);
  }

  const baseline = mergePresetModel(
    input.registryData.presetModel,
    input.registryData.registryOverride,
    input.providerId,
    input.registryData.reasoningProfile.wire,
    input.registryData.reasoningProfile.support,
    input.registryData.serviceTierControl,
  );
  return presetDeltaToInsert(input, baseline, input.registryData.presetModel.id);
}

function dtoToCreateInput(
  dto: CreateModelDto,
  registryData?: ModelRegistryLookup,
): CreateModelInput {
  return {
    ...dto,
    parameters: dto.parameterSupport,
    registryData,
  };
}

type ModelEndpointWrite = {
  endpointTypes?: readonly EndpointType[] | null;
  providerId: string;
};

function toCreateModelEndpointWrite(
  input: Pick<CreateModelInput, 'endpointTypes' | 'providerId'>,
): ModelEndpointWrite {
  return {
    // The legacy single-endpoint behavior is an implicit route: a model with
    // no endpointTypes follows the provider's configured default endpoint.
    endpointTypes: input.endpointTypes ?? [],
    providerId: input.providerId,
  };
}

async function assertModelEndpointWrites(
  tx: Database,
  writes: readonly ModelEndpointWrite[],
): Promise<void> {
  const writesToValidate = writes.filter((write) => {
    if (write.endpointTypes === undefined) {
      return false;
    }

    // Registry providers retain their implicit endpoint routing. Custom providers
    // still validate an omitted/empty endpointTypes value against their default.
    return (
      (write.endpointTypes?.length ?? 0) > 0 ||
      !providerRegistryService.isRegistryProvider(write.providerId)
    );
  });
  if (writesToValidate.length === 0) {
    return;
  }

  const providerIds = Array.from(new Set(writesToValidate.map((write) => write.providerId)));
  const providers = await tx
    .select({
      authConfig: userProviderTable.authConfig,
      defaultChatEndpoint: userProviderTable.defaultChatEndpoint,
      endpointConfigs: userProviderTable.endpointConfigs,
      presetProviderId: userProviderTable.presetProviderId,
      providerId: userProviderTable.providerId,
    })
    .from(userProviderTable)
    .where(inArray(userProviderTable.providerId, providerIds));
  const providersById = new Map(providers.map((provider) => [provider.providerId, provider]));

  for (const write of writesToValidate) {
    const provider = providersById.get(write.providerId);
    if (!provider) {
      throw DataApiErrorFactory.notFound('Provider', write.providerId);
    }
    if (provider.presetProviderId === null) {
      assertCustomProviderModelEndpointTypes({
        authType: provider.authConfig?.type,
        defaultChatEndpoint: provider.defaultChatEndpoint,
        endpointConfigs: provider.endpointConfigs,
        endpointTypes: write.endpointTypes ?? [],
      });
    }
  }
}

export type ModelLimitSource = 'configured' | 'catalog' | 'unknown';

export type ResolvedModelLimitSources = {
  contextWindow: ModelLimitSource;
  maxOutputTokens: ModelLimitSource;
};

export type ResolvedStoredModel = {
  model: Model;
  limitSources: ResolvedModelLimitSources;
};

function resolveStoredLimitSource(
  row: UserModelRow,
  storedValue: number | null,
  resolvedValue: number | undefined,
): ModelLimitSource {
  if (resolvedValue === undefined) return 'unknown';
  if (row.providerId === CLOUD_PROVIDER_ID) return 'catalog';
  return storedValue !== null ? 'configured' : 'catalog';
}

export class ModelService {
  constructor(private readonly prepareRegistry?: () => Promise<void>) {}

  /**
   * Resolved per call rather than injected once, so the instance holds no
   * reference to a particular host generation and a replaced host cannot leave
   * this singleton writing to a closed connection.
   */
  private get dbService() {
    return application.get('DbService');
  }

  private get preferenceService() {
    return application.get('PreferenceService');
  }

  private async getProviderConfigs(
    providerIds: readonly string[],
    db?: Database,
  ): Promise<Map<string, ModelProviderConfig>> {
    // Bundled ids already identify their catalog. Copies need the stored preset identity;
    // load those in batches so a model list never introduces one read per model.
    const customIds = [...new Set(providerIds)].filter(
      (id) => !providerRegistryService.isRegistryProvider(id),
    );
    const configs = new Map<string, ModelProviderConfig>();
    for (const ids of chunks(customIds, sqliteBatchSize)) {
      const where = inArray(userProviderTable.providerId, ids);
      // react-doctor-disable-next-line async-await-in-loop -- chunks respect SQLite's variable limit
      const rows = await (db
        ? db.select(providerConfigColumns).from(userProviderTable).where(where)
        : this.dbService.withRead((sqlite) =>
            readSqliteRows<ModelProviderConfig & { providerId: string }>(
              sqlite,
              sql`SELECT ${providerConfigSelection} FROM ${userProviderTable} WHERE ${where}`,
            ),
          ));
      for (const row of rows) configs.set(row.providerId, row);
    }
    return configs;
  }

  private async enrichModels(
    rows: UserModelRow[],
    options?: { allowStoredFallback?: boolean },
  ): Promise<Model[]> {
    if (rows.length === 0) return [];
    if (!providerRegistryService.isReady()) {
      if (options?.allowStoredFallback) {
        const configs = await this.getProviderConfigs(rows.map((row) => row.providerId));
        return rows.map((row) => materializeStoredModel(row, configs.get(row.providerId)));
      }
      await this.prepareRegistry?.();
      providerRegistryService.assertReady();
    }
    const configs = await this.getProviderConfigs(rows.map((row) => row.providerId));
    return rows.map((row) => enrichModelFromRegistry(row, configs.get(row.providerId)));
  }

  async resolveRegistryModels(providerId: string, modelIds: string[]): Promise<Model[]> {
    const config = (await this.getProviderConfigs([providerId])).get(providerId);
    return providerRegistryService
      .resolveModels(providerId, modelIds, config)
      .map((model) => projectVertexImageModel(model, config));
  }

  async list(query: ModelListQuery = {}): Promise<Model[]> {
    const conditions: SQL[] = [];
    if (query.id) {
      conditions.push(eq(userModelTable.id, query.id));
    }
    if (query.providerId) {
      conditions.push(eq(userModelTable.providerId, query.providerId));
    }
    if (query.enabled !== undefined) {
      conditions.push(eq(userModelTable.isEnabled, query.enabled));
    }

    const rows = await this.dbService.withRead((sqlite) =>
      readSqliteRows(
        sqlite,
        sql`SELECT ${modelSelection} FROM ${userModelTable}
        WHERE ${and(...conditions) ?? sql`1 = 1`}
        ORDER BY ${asc(userModelTable.providerId)}, ${asc(userModelTable.orderKey)}`,
      ),
    );
    const models = await this.enrichModels(rows.map(decodeModelRow), { allowStoredFallback: true });
    return query.capability
      ? models.filter((model) => model.capabilities.includes(query.capability as never))
      : models;
  }

  async getById(id: string): Promise<Model | null> {
    const [row] = await this.dbService.withReadDb((db) =>
      db.select().from(userModelTable).where(eq(userModelTable.id, id)).limit(1),
    );
    return row ? (await this.enrichModels([row]))[0] : null;
  }

  async getResolvedById(id: string): Promise<ResolvedStoredModel | null> {
    const [row] = await this.dbService.withReadDb((db) =>
      db.select().from(userModelTable).where(eq(userModelTable.id, id)).limit(1),
    );
    if (!row) return null;
    const model = (await this.enrichModels([row]))[0];
    return {
      model,
      limitSources: {
        contextWindow: resolveStoredLimitSource(row, row.contextWindow, model.contextWindow),
        maxOutputTokens: resolveStoredLimitSource(row, row.maxOutputTokens, model.maxOutputTokens),
      },
    };
  }

  async getByKey(providerId: string, modelId: string): Promise<Model> {
    const [row] = await this.dbService.withReadDb((db) =>
      db
        .select()
        .from(userModelTable)
        .where(and(eq(userModelTable.providerId, providerId), eq(userModelTable.modelId, modelId)))
        .limit(1),
    );
    if (!row) {
      throw DataApiErrorFactory.notFound('Model', `${providerId}/${modelId}`);
    }
    return (await this.enrichModels([row]))[0];
  }

  async create(input: CreateModelInput): Promise<Model> {
    providerRegistryService.assertReady();
    const row = (await this.dbService.withWriteTx(async (tx) => {
      await assertModelEndpointWrites(tx, [toCreateModelEndpointWrite(input)]);
      return insertWithOrderKey(tx, userModelTable, buildModelInsertValues(input), {
        pkColumn: userModelTable.id,
        scope: eq(userModelTable.providerId, input.providerId),
      });
    })) as UserModelRow;
    return (await this.enrichModels([row]))[0];
  }

  async batchCreate(inputs: CreateModelInput[]): Promise<Model[]> {
    if (inputs.length === 0) {
      return [];
    }
    providerRegistryService.assertReady();
    const values = inputs.map(buildModelInsertValues);
    const rows = await this.dbService.withWriteTx(async (tx) => {
      await assertModelEndpointWrites(tx, inputs.map(toCreateModelEndpointWrite));
      const result: UserModelRow[] = [];
      for (const providerId of new Set(values.map((value) => value.providerId))) {
        const scopedValues = values.filter((value) => value.providerId === providerId);
        // react-doctor-disable-next-line async-await-in-loop -- order keys depend on prior writes in this transaction
        const inserted = (await insertManyWithOrderKey(tx, userModelTable, scopedValues, {
          pkColumn: userModelTable.id,
          scope: eq(userModelTable.providerId, providerId),
        })) as UserModelRow[];
        result.push(...inserted);
      }
      return result;
    });
    return this.enrichModels(rows);
  }

  async createDtos(dtos: CreateModelDto[]): Promise<Model[]> {
    const configs = await this.getProviderConfigs(dtos.map((dto) => dto.providerId));
    const inputs = dtos.map((dto) =>
      dtoToCreateInput(
        dto,
        providerRegistryService.lookupModel(
          dto.providerId,
          dto.modelId,
          configs.get(dto.providerId),
        ),
      ),
    );
    return this.batchCreate(inputs);
  }

  async update(providerId: string, modelId: string, dto: UpdateModelDto): Promise<Model> {
    providerRegistryService.assertReady();
    const { changed, model, nameChanged } = await this.dbService.withWriteTx(async (tx) => {
      const [existing] = await tx
        .select()
        .from(userModelTable)
        .where(and(eq(userModelTable.providerId, providerId), eq(userModelTable.modelId, modelId)))
        .limit(1);
      if (!existing) {
        throw DataApiErrorFactory.notFound('Model', `${providerId}/${modelId}`);
      }

      await assertModelEndpointWrites(tx, [{ endpointTypes: dto.endpointTypes, providerId }]);

      const config = (await this.getProviderConfigs([providerId], tx)).get(providerId);
      const updates = this.buildUpdates(existing, dto, config);
      if (Object.keys(updates).length === 0) {
        return {
          changed: false,
          model: enrichModelFromRegistry(existing, config),
          nameChanged: false,
        };
      }
      const [row] = await tx
        .update(userModelTable)
        .set(updates)
        .where(and(eq(userModelTable.providerId, providerId), eq(userModelTable.modelId, modelId)))
        .returning();
      return {
        changed: true,
        model: enrichModelFromRegistry(row, config),
        nameChanged: 'name' in updates,
      };
    });
    if (changed) {
      publishDataApiChanges([
        '/models',
        `/models/${model.id}`,
        ...(nameChanged ? ['/agents'] : []),
      ]);
    }
    return model;
  }

  async bulkUpdate(
    items: { modelId: string; patch: UpdateModelDto; providerId: string }[],
  ): Promise<Model[]> {
    if (items.length === 0) {
      return [];
    }
    providerRegistryService.assertReady();
    const { nameChanged, rows, updatedIds } = await this.dbService.withWriteTx(async (tx) => {
      await assertModelEndpointWrites(
        tx,
        items.map(({ patch, providerId }) => ({
          endpointTypes: patch.endpointTypes,
          providerId,
        })),
      );
      const result: UserModelRow[] = [];
      const changedIds: string[] = [];
      let renamed = false;
      const configs = await this.getProviderConfigs(
        items.map((item) => item.providerId),
        tx,
      );
      for (const { modelId, patch, providerId } of items) {
        // react-doctor-disable-next-line async-await-in-loop -- the transaction must preserve request order and atomicity
        const [existing] = await tx
          .select()
          .from(userModelTable)
          .where(
            and(eq(userModelTable.providerId, providerId), eq(userModelTable.modelId, modelId)),
          )
          .limit(1);
        if (!existing) {
          throw DataApiErrorFactory.notFound('Model', `${providerId}/${modelId}`);
        }
        const updates = this.buildUpdates(existing, patch, configs.get(providerId));
        if (Object.keys(updates).length === 0) {
          result.push(existing);
          continue;
        }
        // react-doctor-disable-next-line async-await-in-loop -- see transaction ordering above
        const [row] = await tx
          .update(userModelTable)
          .set(updates)
          .where(
            and(eq(userModelTable.providerId, providerId), eq(userModelTable.modelId, modelId)),
          )
          .returning();
        result.push(row);
        changedIds.push(row.id);
        if ('name' in updates) renamed = true;
      }
      return { nameChanged: renamed, rows: result, updatedIds: changedIds };
    });
    if (updatedIds.length > 0) {
      publishDataApiChanges([
        '/models',
        ...updatedIds.map((id) => `/models/${id}`),
        ...(nameChanged ? ['/agents'] : []),
      ]);
    }
    return this.enrichModels(rows);
  }

  /** Compatibility method used by the mobile workflow backend. */
  async delete(id: UniqueModelId): Promise<boolean> {
    const { modelId, providerId } = parseUniqueModelId(id);
    try {
      await this.deleteByKey(providerId, modelId);
      return true;
    } catch (error) {
      if (isDataApiCode(error, ErrorCode.NOT_FOUND) || isDefaultModelError(error)) {
        return false;
      }
      throw error;
    }
  }

  async deleteByKey(providerId: string, modelId: string): Promise<void> {
    const id = createUniqueModelId(providerId, modelId);
    await this.assertNotUsedAsDefault(id, `delete model ${id}`);

    await this.dbService.withWriteTx(async (tx) => {
      await tx
        .update(agentSessionTable)
        .set({ updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt) })
        .where(eq(agentSessionTable.model, id));
      await tx
        .update(agentTable)
        .set({ updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt) })
        .where(eq(agentTable.model, id));
      const rows = await tx
        .delete(userModelTable)
        .where(and(eq(userModelTable.providerId, providerId), eq(userModelTable.modelId, modelId)))
        .returning({ id: userModelTable.id });
      if (rows.length === 0) {
        throw DataApiErrorFactory.notFound('Model', `${providerId}/${modelId}`);
      }
    });
    publishDataApiChanges(['/models', `/models/${id}`, '/agents']);
  }

  async bulkDelete(items: { modelId: string; providerId: string }[]): Promise<void> {
    const uniqueItems = new Map<string, { modelId: string; providerId: string }>();
    for (const item of items) {
      uniqueItems.set(createUniqueModelId(item.providerId, item.modelId), item);
    }
    const ids = [...uniqueItems.keys()];
    if (ids.length === 0) {
      return;
    }
    for (const id of ids) {
      await this.assertNotUsedAsDefault(id, `delete model ${id}`);
    }

    await this.dbService.withWriteTx(async (tx) => {
      const existingIds = new Set<string>();
      for (const idChunk of chunks(ids, sqliteBatchSize)) {
        // react-doctor-disable-next-line async-await-in-loop -- chunks avoid SQLite's variable limit
        const rows = await tx
          .select({ id: userModelTable.id })
          .from(userModelTable)
          .where(inArray(userModelTable.id, idChunk));
        for (const row of rows) {
          existingIds.add(row.id);
        }
      }
      const missingId = ids.find((id) => !existingIds.has(id));
      if (missingId) {
        throw DataApiErrorFactory.notFound('Model', missingId);
      }

      for (const idChunk of chunks(ids, sqliteBatchSize)) {
        // Keep Agent and Session row versions ahead of the FK's model -> null cascade.
        // react-doctor-disable-next-line async-await-in-loop -- chunks avoid SQLite's variable limit
        await tx
          .update(agentSessionTable)
          .set({ updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt) })
          .where(inArray(agentSessionTable.model, idChunk));
        // react-doctor-disable-next-line async-await-in-loop -- chunks avoid SQLite's variable limit
        await tx
          .update(agentTable)
          .set({ updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt) })
          .where(inArray(agentTable.model, idChunk));
        // react-doctor-disable-next-line async-await-in-loop -- chunks avoid SQLite's variable limit
        await tx.delete(userModelTable).where(inArray(userModelTable.id, idChunk));
      }
    });
    publishDataApiChanges(['/models', ...ids.map((id) => `/models/${id}`), '/agents']);
  }

  async reconcileProviderModels(
    providerId: string,
    input: ReconcileProviderModelsInput,
    providerConfig?: {
      defaultChatEndpoint?: EndpointType | null;
      presetProviderId?: string | null;
    },
  ): Promise<ReconcileProviderModelsResult> {
    const result = await this.applyReconcile(providerId, input, providerConfig);
    if (result.removedIds.length > 0 || result.inserted.length > 0) {
      publishDataApiChanges([
        '/models',
        ...result.removedIds.map((id) => `/models/${id}`),
        ...(result.removedIds.length > 0 ? ['/agents'] : []),
      ]);
    }
    return {
      added: await this.enrichModels(result.inserted),
      removedIds: result.removedIds,
    };
  }

  async reorder(id: UniqueModelId, anchor: OrderRequest): Promise<void> {
    await this.reorderBatch([{ anchor, id }]);
  }

  async reorderBatch(moves: { anchor: OrderRequest; id: UniqueModelId }[]): Promise<void> {
    if (moves.length === 0) {
      return;
    }

    await this.dbService.withWriteTx((tx) =>
      applyScopedMoves(tx, userModelTable, moves, {
        pkColumn: userModelTable.id,
        scopeColumn: userModelTable.providerId,
      }),
    );

    publishDataApiChanges(['/models']);
  }

  async createFromRegistry(
    input: Omit<CreateModelInput, 'registryData'>,
    providerConfig?: {
      defaultChatEndpoint?: EndpointType | null;
      presetProviderId?: string | null;
    },
  ): Promise<Model> {
    const registryData = providerRegistryService.lookupModel(
      input.providerId,
      input.modelId,
      providerConfig ?? (await this.getProviderConfigs([input.providerId])).get(input.providerId),
    );
    return this.create({ ...input, registryData });
  }

  async getNamesByUniqueIds(
    uniqueIds: (string | null | undefined)[],
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const ids = Array.from(
      new Set(uniqueIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
    );
    if (ids.length === 0) {
      return result;
    }
    const { rows, configs } = await this.dbService.withReadDb(async (db) => {
      const modelRows = await db
        .select()
        .from(userModelTable)
        .where(inArray(userModelTable.id, ids));
      const providerConfigs = providerRegistryService.isReady()
        ? await this.getProviderConfigs(
            modelRows.map((row) => row.providerId),
            db,
          )
        : new Map<string, ModelProviderConfig>();
      return { rows: modelRows, configs: providerConfigs };
    });
    for (const row of rows) {
      // History can display stored names before the first catalog download completes.
      const name = providerRegistryService.isReady()
        ? enrichModelFromRegistry(row, configs.get(row.providerId)).name
        : (row.name ?? row.modelId);
      if (name) result.set(row.id, name);
    }
    return result;
  }

  private buildUpdates(
    existing: UserModelRow,
    dto: UpdateModelDto,
    providerConfig?: ModelProviderConfig,
  ): Partial<InsertUserModelRow> {
    const updates: Partial<InsertUserModelRow> = {};
    let baseline: Model | null = null;
    if (existing.presetModelId) {
      const lookup = lookupStoredModel(existing, providerConfig);
      if (lookup.presetModel) {
        baseline = mergePresetModel(
          lookup.presetModel,
          lookup.registryOverride,
          existing.providerId,
          lookup.reasoningProfile.wire,
          lookup.reasoningProfile.support,
        );
      }
    }

    for (const entry of UPDATE_MODEL_FIELD_MAP) {
      const [dtoKey, dbKey] = Array.isArray(entry)
        ? entry
        : [entry, entry as keyof InsertUserModelRow];
      const value = dto[dtoKey];
      if (value === undefined) {
        continue;
      }
      const baselineKey = dbKey === 'parameters' ? 'parameterSupport' : dbKey;
      const storedValue =
        existing.presetModelId && baseline && presetDeltaFields.has(dbKey)
          ? deepEqual(value, baseline[baselineKey as keyof Model])
            ? null
            : value
          : value;
      (updates as Record<string, unknown>)[dbKey] = storedValue;
    }
    const targetCapabilities =
      dto.capabilities ?? existing.capabilities ?? baseline?.capabilities ?? [];
    if (
      dto.inputModalities &&
      !dto.inputModalities.includes(MODALITY.IMAGE) &&
      !targetCapabilities.includes(MODEL_CAPABILITY.IMAGE_RECOGNITION)
    ) {
      updates.inputModalities = dto.inputModalities;
      updates.capabilities = targetCapabilities;
    }
    if (updates.capabilities !== undefined) {
      updates.capabilitiesExplicit = updates.capabilities !== null;
    }
    if (dto.inputModalities !== undefined) {
      updates.inputModalitiesExplicit = updates.inputModalities !== null;
    }
    return updates;
  }

  private async applyReconcile(
    providerId: string,
    input: ReconcileProviderModelsInput,
    providerConfig:
      | {
          defaultChatEndpoint?: EndpointType | null;
          presetProviderId?: string | null;
        }
      | undefined,
  ): Promise<{ inserted: UserModelRow[]; removedIds: string[] }> {
    const toAdd = input.toAdd ?? [];
    const requestedRemoveIds = Array.from(new Set(input.toRemove ?? []));
    if (toAdd.length === 0 && requestedRemoveIds.length === 0) {
      return { inserted: [], removedIds: [] };
    }

    const config = providerConfig ?? (await this.getProviderConfigs([providerId])).get(providerId);
    const values = toAdd.map((model) => {
      const registryData =
        model.registryData ??
        providerRegistryService.lookupModel(providerId, model.modelId, config);
      return buildModelInsertValues({ ...model, providerId, registryData });
    });
    const defaultIds = await this.getUserDefaultModelIds();

    return this.dbService.withWriteTx(async (tx) => {
      await assertModelEndpointWrites(
        tx,
        toAdd.map((model) => ({ endpointTypes: model.endpointTypes ?? [], providerId })),
      );
      const existingRows: Pick<UserModelRow, 'id' | 'presetModelId'>[] = [];
      for (const idChunk of chunks(requestedRemoveIds, sqliteBatchSize)) {
        // react-doctor-disable-next-line async-await-in-loop -- chunks avoid SQLite's variable limit
        existingRows.push(
          ...(await tx
            .select({ id: userModelTable.id, presetModelId: userModelTable.presetModelId })
            .from(userModelTable)
            .where(
              and(eq(userModelTable.providerId, providerId), inArray(userModelTable.id, idChunk)),
            )),
        );
      }

      const protectedIds = new Set(
        existingRows.flatMap((row) =>
          !row.presetModelId || defaultIds.has(row.id) ? [row.id] : [],
        ),
      );
      const removableIds = existingRows.flatMap((row) =>
        protectedIds.has(row.id) ? [] : [row.id],
      );
      const removedIds: string[] = [];
      for (const idChunk of chunks(removableIds, sqliteBatchSize)) {
        // Keep Agent and Session row versions ahead of the FK's model -> null cascade.
        // react-doctor-disable-next-line async-await-in-loop -- chunks avoid SQLite's variable limit
        await tx
          .update(agentSessionTable)
          .set({ updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt) })
          .where(inArray(agentSessionTable.model, idChunk));
        // react-doctor-disable-next-line async-await-in-loop -- chunks avoid SQLite's variable limit
        await tx
          .update(agentTable)
          .set({ updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt) })
          .where(inArray(agentTable.model, idChunk));
        // react-doctor-disable-next-line async-await-in-loop -- chunks avoid SQLite's variable limit
        const rows = await tx
          .delete(userModelTable)
          .where(
            and(eq(userModelTable.providerId, providerId), inArray(userModelTable.id, idChunk)),
          )
          .returning({ id: userModelTable.id });
        removedIds.push(...rows.map((row: { id: string }) => row.id));
      }
      const inserted: UserModelRow[] = [];
      const insertableValues = values.filter((value) => !protectedIds.has(value.id));
      for (const valueChunk of chunks(insertableValues, getInsertBatchSize(insertableValues))) {
        // react-doctor-disable-next-line async-await-in-loop -- later order keys depend on prior chunks
        inserted.push(
          ...((await insertManyWithOrderKey(tx, userModelTable, valueChunk, {
            pkColumn: userModelTable.id,
            scope: eq(userModelTable.providerId, providerId),
          })) as UserModelRow[]),
        );
      }

      return { inserted, removedIds };
    });
  }

  private async assertNotUsedAsDefault(id: string, operation: string): Promise<void> {
    if ((await this.getUserDefaultModelIds()).has(id)) {
      throw DataApiErrorFactory.invalidOperation(operation, modelInUseAsDefaultReason);
    }
  }

  private async getUserDefaultModelIds(): Promise<Set<string>> {
    const values = await Promise.all([
      this.preferenceService.get('agent.default_model_id'),
      this.preferenceService.get('agent.session_naming.model_id'),
      this.preferenceService.get('feature.paintings.default_model_id'),
      this.preferenceService.get('feature.translate.model_id'),
    ]);
    return new Set(values.filter((id): id is string => typeof id === 'string' && id.length > 0));
  }
}

function assertAnchorUserOwnedProvider(anchor: OrderRequest): void {
  if ('before' in anchor) {
    assertUserOwnedProvider(anchor.before);
  } else if ('after' in anchor) {
    assertUserOwnedProvider(anchor.after);
  }
}

// The organization supplies an enterprise profile's models.
guardMethods(
  ModelService,
  providerSettingsChecks<ModelService>('model', [
    'create',
    'batchCreate',
    'createDtos',
    'update',
    'bulkUpdate',
    'delete',
    'deleteByKey',
    'bulkDelete',
    'reconcileProviderModels',
    'reorder',
    'reorderBatch',
    'createFromRegistry',
  ]),
);

guardMethods(ModelService, {
  create: (input) => assertUserOwnedProvider(input.providerId),
  batchCreate: (inputs) => inputs.forEach((input) => assertUserOwnedProvider(input.providerId)),
  createDtos: (inputs) => inputs.forEach((input) => assertUserOwnedProvider(input.providerId)),
  update: (id) => assertUserOwnedProvider(id),
  bulkUpdate: (inputs) => inputs.forEach((input) => assertUserOwnedProvider(input.providerId)),
  delete: (id) => assertUserOwnedProvider(id),
  deleteByKey: (id) => assertUserOwnedProvider(id),
  bulkDelete: (inputs) => inputs.forEach((input) => assertUserOwnedProvider(input.providerId)),
  reconcileProviderModels: (id) => assertUserOwnedProvider(id),
  reorder: (id, anchor) => {
    assertUserOwnedProvider(id);
    assertAnchorUserOwnedProvider(anchor);
  },
  reorderBatch: (moves) =>
    moves.forEach((move) => {
      assertUserOwnedProvider(move.id);
      assertAnchorUserOwnedProvider(move.anchor);
    }),
  createFromRegistry: (input) => assertUserOwnedProvider(input.providerId),
});

function chunks<TValue>(values: TValue[], size: number): TValue[][] {
  const result: TValue[][] = [];
  for (let offset = 0; offset < values.length; offset += size) {
    result.push(values.slice(offset, offset + size));
  }
  return result;
}

function getInsertBatchSize(values: ModelInputWithoutOrderKey[]): number {
  const variablesPerRow = values.reduce(
    (maximum, value) =>
      Math.max(maximum, Object.keys(value).length + userModelGeneratedVariablesPerRow),
    1,
  );
  return Math.max(1, Math.floor(sqliteMaxVariables / variablesPerRow));
}

function isDataApiCode(error: unknown, code: ErrorCode): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

function isDefaultModelError(error: unknown): boolean {
  return (
    isDataApiCode(error, ErrorCode.INVALID_OPERATION) &&
    error instanceof Error &&
    error.message.includes(modelInUseAsDefaultReason)
  );
}
