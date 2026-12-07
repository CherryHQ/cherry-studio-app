import {
  configuredEndpointsSchema,
  pairingQrSchema,
  remoteCapabilitiesSchema,
} from '@cherrystudio/remote-protocol';
import * as z from 'zod';

import type { DesktopConnection } from '@/shared/data/types/desktopConnection';
import {
  ENDPOINT_TYPE,
  MODALITY,
  MODEL_CAPABILITY,
  objectValues,
  ReasoningConfigSchema,
  RuntimeModelPricingSchema,
} from '@/shared/data/types/model';

export const DesktopConnectionFailureSchema = z.object({
  address: z.string().max(512),
  kind: z.enum(['timeout', 'websocket']),
  closeCode: z.number().int().min(1000).max(4999).optional(),
  message: z.string().max(400).optional(),
});
export type DesktopConnectionFailure = z.infer<typeof DesktopConnectionFailureSchema>;

export const DesktopRemoteAgentSchema = z.object({
  protocolVersion: z.number().int().positive(),
  instanceId: z.string().uuid(),
  port: z.number().int().min(1).max(65_535),
  path: z.string().regex(/^\/(?!\/)[^?#\s]*$/),
  serverPublicKey: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
});
export type DesktopRemoteAgent = z.infer<typeof DesktopRemoteAgentSchema>;

export const DesktopPairingQrSchema = pairingQrSchema;
export type DesktopPairingQr = z.infer<typeof DesktopPairingQrSchema>;

export const PairDesktopConnectionSchema = DesktopPairingQrSchema.and(
  z.object({
    capabilities: remoteCapabilitiesSchema,
    connectionId: z.string().uuid().optional(),
  }),
);
export type PairDesktopConnectionDto = z.infer<typeof PairDesktopConnectionSchema>;

export const UpdateDesktopConnectionSchema = z
  .object({
    alias: z
      .string()
      .trim()
      .max(128)
      .transform((name) => name || null)
      .nullable()
      .optional(),
    configuredEndpoints: configuredEndpointsSchema.optional(),
  })
  .refine((value) => value.alias !== undefined || value.configuredEndpoints !== undefined, {
    message: 'At least one connection field is required',
  });
export type UpdateDesktopConnectionDto = z.infer<typeof UpdateDesktopConnectionSchema>;

/** Shown while the desktop user approves the claim; the code must match the desktop's. */
export type DesktopPairingClaim = { expiresAt: string; verificationCode: string };

const ApiKeySchema = z.looseObject({
  id: z.string().min(1),
  isEnabled: z.boolean(),
  key: z.string().min(1),
  label: z.string().optional(),
});

const AuthConfigSchema = z.discriminatedUnion('type', [
  z.looseObject({
    headerName: z.string().optional(),
    prefix: z.string().optional(),
    required: z.boolean().optional(),
    type: z.literal('api-key'),
  }),
  z.looseObject({
    accessKeyId: z.string().optional(),
    region: z.string(),
    secretAccessKey: z.string().optional(),
    type: z.literal('iam-aws'),
  }),
  z.looseObject({ region: z.string(), type: z.literal('api-key-aws') }),
  z.looseObject({
    credentials: z.record(z.string(), z.unknown()).optional(),
    location: z.string(),
    project: z.string(),
    type: z.literal('iam-gcp'),
  }),
  z.looseObject({
    apiVersion: z.string(),
    deploymentId: z.string().optional(),
    type: z.literal('iam-azure'),
  }),
]);

const DesktopAuthTypeSchema = z.enum([
  'api-key',
  'oauth',
  'iam-aws',
  'api-key-aws',
  'iam-gcp',
  'iam-azure',
]);

const EndpointConfigSchema = z.looseObject({
  adapterFamily: z.string().optional(),
  baseUrl: z.string().optional(),
  modelsApiUrls: z
    .looseObject({
      default: z.string().optional(),
      embedding: z.string().optional(),
      image: z.string().optional(),
      reranker: z.string().optional(),
    })
    .optional(),
  reasoningFormatType: z.string().optional(),
});

const ProviderSettingsSchema = z.looseObject({
  apiVersion: z.string().optional(),
  cacheControl: z
    .looseObject({
      cacheLastNMessages: z.number().optional(),
      cacheSystemMessage: z.boolean().optional(),
      enabled: z.boolean(),
      tokenThreshold: z.number().optional(),
    })
    .optional(),
  extraHeaders: z.record(z.string(), z.string()).optional(),
  isAuthed: z.boolean().optional(),
  keepAliveTime: z.number().optional(),
  notes: z.string().optional(),
  rateLimit: z.number().optional(),
  serviceTier: z.string().nullable().optional(),
  streamOptions: z.looseObject({ includeUsage: z.boolean().optional() }).optional(),
  summaryText: z.enum(['auto', 'concise', 'detailed']).nullable().optional(),
  timeout: z.number().optional(),
  verbosity: z.string().nullable().optional(),
});

const ProviderIdSchema = z
  .string()
  .min(1)
  .refine((value) => !value.includes('::'), 'Provider ID cannot contain "::"');
const RawModelIdSchema = z
  .string()
  .min(1)
  .refine((value) => !value.includes('?') && !value.includes('#'), 'Invalid model ID');

const DesktopParameterSupportSchema = z.looseObject({
  frequencyPenalty: z.boolean().optional(),
  maxTokens: z.boolean().optional(),
  presencePenalty: z.boolean().optional(),
  stopSequences: z.boolean().optional(),
  systemMessage: z.boolean().optional(),
  temperature: z
    .looseObject({ max: z.number().optional(), min: z.number().optional(), supported: z.boolean() })
    .optional(),
  topK: z
    .looseObject({ max: z.number().optional(), min: z.number().optional(), supported: z.boolean() })
    .optional(),
  topP: z
    .looseObject({ max: z.number().optional(), min: z.number().optional(), supported: z.boolean() })
    .optional(),
});

function mapParameterRange(value: { max?: number; min?: number; supported: boolean }) {
  return {
    supported: value.supported,
    ...(value.min !== undefined && value.max !== undefined
      ? { range: { max: value.max, min: value.min } }
      : {}),
  };
}

function mapParameterSupport(value: z.infer<typeof DesktopParameterSupportSchema>) {
  const { temperature, topK, topP, ...flags } = value;
  return {
    ...flags,
    ...(temperature ? { temperature: mapParameterRange(temperature) } : {}),
    ...(topK ? { topK: mapParameterRange(topK) } : {}),
    ...(topP ? { topP: mapParameterRange(topP) } : {}),
  };
}

export const DesktopProviderModelSchema = z
  .looseObject({
    apiModelId: RawModelIdSchema,
    capabilities: z.array(z.enum(objectValues(MODEL_CAPABILITY))).optional(),
    contextWindow: z.number().int().positive().optional(),
    description: z.string().optional(),
    endpointTypes: z.array(z.enum(objectValues(ENDPOINT_TYPE))).optional(),
    group: z.string().optional(),
    id: z.string().min(1),
    inputModalities: z.array(z.enum(objectValues(MODALITY))).optional(),
    isDeprecated: z.boolean().optional(),
    isEnabled: z.boolean().optional(),
    isHidden: z.boolean().optional(),
    maxInputTokens: z.number().int().positive().optional(),
    maxOutputTokens: z.number().int().positive().optional(),
    name: z.string().optional(),
    notes: z.string().trim().nullish(),
    outputModalities: z.array(z.enum(objectValues(MODALITY))).optional(),
    parameterSupport: DesktopParameterSupportSchema.optional(),
    presetModelId: RawModelIdSchema.nullable().optional(),
    pricing: RuntimeModelPricingSchema.optional(),
    providerId: ProviderIdSchema,
    reasoning: ReasoningConfigSchema.optional(),
    remark: z.string().trim().nullish(),
    supportsStreaming: z.boolean().optional(),
  })
  .transform(({ apiModelId, notes, parameterSupport, remark, ...model }) => ({
    ...model,
    modelId: apiModelId,
    remark: notes || remark || undefined,
    ...(parameterSupport ? { parameters: mapParameterSupport(parameterSupport) } : {}),
  }));
export type DesktopProviderModel = z.infer<typeof DesktopProviderModelSchema>;

const DesktopProviderPayloadSchema = z.looseObject({
  apiFeatures: z
    .looseObject({
      arrayContent: z.boolean().optional(),
      reportsActualCost: z.boolean().optional(),
      serviceTier: z.boolean().optional(),
      streamOptions: z.boolean().optional(),
      verbosity: z.boolean().optional(),
    })
    .optional(),
  apiHost: z.string().optional(),
  apiKeys: z.array(ApiKeySchema).default([]),
  authConfig: z.unknown().optional(),
  authMethods: z.array(z.enum(['api-key', 'oauth', 'external-cli'])).optional(),
  authOptional: z.boolean().optional(),
  authType: DesktopAuthTypeSchema.optional(),
  defaultChatEndpoint: z.enum(objectValues(ENDPOINT_TYPE)).optional(),
  endpointConfigs: z
    .partialRecord(z.enum(objectValues(ENDPOINT_TYPE)), EndpointConfigSchema)
    .optional(),
  id: ProviderIdSchema,
  isEnabled: z.boolean().optional(),
  models: z.array(z.unknown()),
  name: z.string().min(1),
  presetProviderId: ProviderIdSchema.optional(),
  providerSettings: ProviderSettingsSchema.optional(),
  reportsActualCost: z.boolean().optional(),
  settings: ProviderSettingsSchema.optional(),
  type: z.string().optional(),
});

/** Identity is all a rejected provider needs: the picker still lists it, disabled. */
const DesktopProviderIdentitySchema = z.looseObject({
  id: ProviderIdSchema,
  isEnabled: z.boolean().optional(),
  name: z.string().min(1),
});

export const DesktopProviderSnapshotSchema = DesktopProviderPayloadSchema.transform((provider) => {
  const oauth =
    provider.authType === 'oauth' ||
    z.object({ type: z.literal('oauth') }).safeParse(provider.authConfig).success;
  return {
    ...provider,
    models: collectModels(provider.models),
    // Keep import eligibility metadata, but never retain a desktop account grant.
    ...(oauth ? { authType: 'oauth' as const, authConfig: null } : {}),
  };
});
export type DesktopProviderSnapshot = z.infer<typeof DesktopProviderSnapshotSchema> & {
  /** The desktop sent fields this build cannot read; only the provider's identity survived. */
  unreadable?: boolean;
};

/** A model the desktop describes in terms this build lacks is dropped, not fatal. */
function collectModels(items: unknown[]): DesktopProviderModel[] {
  const seen = new Set<string>();
  const models: DesktopProviderModel[] = [];
  for (const item of items) {
    const parsed = DesktopProviderModelSchema.safeParse(item);
    if (!parsed.success || seen.has(parsed.data.modelId)) continue;
    seen.add(parsed.data.modelId);
    models.push(parsed.data);
  }
  return models;
}

function readProvider(item: unknown): DesktopProviderSnapshot | undefined {
  const parsed = DesktopProviderSnapshotSchema.safeParse(item);
  if (parsed.success) return parsed.data;
  const identity = DesktopProviderIdentitySchema.safeParse(item);
  return identity.success
    ? { ...identity.data, apiKeys: [], models: [], unreadable: true }
    : undefined;
}

/** One unreadable provider must not cost the user every other provider on the desktop. */
function collectProviders(items: unknown[]): DesktopProviderSnapshot[] {
  const seen = new Set<string>();
  const providers: DesktopProviderSnapshot[] = [];
  for (const item of items) {
    const provider = readProvider(item);
    if (!provider || seen.has(provider.id)) continue;
    seen.add(provider.id);
    providers.push(provider);
  }
  return providers;
}

export const DesktopProvidersSnapshotSchema = z
  .looseObject({ providers: z.array(z.unknown()), version: z.number().int() })
  .transform((snapshot) => ({ ...snapshot, providers: collectProviders(snapshot.providers) }));
export type DesktopProvidersSnapshot = z.infer<typeof DesktopProvidersSnapshotSchema>;

export function parseSupportedAuthConfig(value: unknown) {
  const parsed = AuthConfigSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export type DesktopImportMode = 'provider' | 'provider-models';
export type DesktopImportUnavailableReason =
  | 'unsupported-auth'
  | 'missing-api-key'
  | 'unsupported-endpoint'
  | 'unreadable';

export const DesktopImportSelectionsSchema = z.strictObject({
  selections: z
    .array(
      z.strictObject({
        mode: z.enum(['provider', 'provider-models']),
        providerId: z.string().min(1),
      }),
    )
    .min(1),
});
export type DesktopImportSelectionsDto = z.infer<typeof DesktopImportSelectionsSchema>;

export type DesktopImportPreview = {
  providers: {
    action: 'add' | 'update';
    id: string;
    models: { action: 'add' | 'skip' | 'update'; modelId: string; name: string }[];
    name: string;
    unavailableReason?: DesktopImportUnavailableReason;
    accountNotice?: 'sign-in-for-balance';
  }[];
};

export type DesktopImportResult = {
  modelsAdded: number;
  modelsSkipped: number;
  modelsUpdated: number;
  providersAdded: number;
  providersUpdated: number;
};

export type DesktopConnectionSchemas = {
  '/desktop-connections': {
    GET: { response: { items: DesktopConnection[]; total: number } };
  };
  '/desktop-connections/:id': {
    GET: { params: { id: string }; response: DesktopConnection };
    PATCH: {
      params: { id: string };
      body: UpdateDesktopConnectionDto;
      response: DesktopConnection;
    };
  };
};
