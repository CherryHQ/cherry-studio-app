import { getBaseUrl } from '@cherrystudio/ai-runtime/provider';

import type { McpServerMutations, McpServerService } from '@/backend/data/services/mcpServer';
import type { ModelService } from '@/backend/data/services/model';
import type { ProviderService } from '@/backend/data/services/provider';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import type { McpModule } from '@/shared/contracts/mcp';
import type { ModelsModule, ModelPullResult } from '@/shared/contracts/models';
import type { ProvidersModule } from '@/shared/contracts/providers';
import type {
  ServiceApproval,
  ServiceChoice,
  ServicePlan,
  ServiceSetupModule,
  ServiceStep,
} from '@/shared/contracts/serviceSetup';
import { getActiveProfile } from '@/shared/data/activeProfile';
import { editionCapabilities } from '@/shared/data/managedPolicy';
import type { RemoteMcpServer } from '@/shared/data/types/mcpServer';
import {
  createUniqueModelId,
  isUniqueModelId,
  parseUniqueModelId,
  UniqueModelIdSchema,
} from '@/shared/data/types/model';
import type { PluginCatalogEntry, PluginConnection } from '@/shared/data/types/plugin';
import type { Provider } from '@/shared/data/types/provider';
import { deepEqual } from '@/shared/utils/deepEqual';
import { parseMcpHeaders } from '@/shared/utils/mcpHeaders';

import { selectInitialModelsToAutoAdd } from '../modelSetup/initialModels';
import { getProviderConfigurationIssue } from '../providers/providerConfiguration';

type Dependencies = {
  pending(sessionId: string, approvalId: string): unknown;
  providers: Pick<
    ProvidersModule,
    'accounts' | 'listCatalog' | 'getSetupStatus' | 'getPresetPreview' | 'importPreset' | 'enable'
  >;
  providerData: Pick<ProviderService, 'update'>;
  modelData: Pick<ModelService, 'getById'>;
  models: Pick<ModelsModule, 'reconcile'> & {
    pull(
      id: string,
      signal: AbortSignal,
      candidate?: { provider: Provider; apiKey: string },
    ): Promise<ModelPullResult>;
  };
  mcp: Pick<McpModule, 'listTools'> & {
    verifyToolAccess(
      config: Parameters<McpModule['getServerInfo']>[0],
      signal: AbortSignal,
    ): Promise<void>;
    beginOAuth(
      input: Parameters<McpModule['beginOAuth']>[0],
      approval: { expectedUpdatedAt?: string; check: () => void },
    ): ReturnType<McpModule['beginOAuth']>;
  };
  servers: Pick<McpServerService, 'list'>;
  mutations: Pick<McpServerMutations, 'createServer' | 'updateServer'>;
  plugins(): PluginCatalogEntry[];
  connections(): Promise<PluginConnection[]>;
};

export interface ServiceSetup extends ServiceSetupModule {
  plan(choice: ServiceChoice, sessionId: string): Promise<ServicePlan>;
  receipt(choice: ServiceChoice, signal: AbortSignal): Promise<object>;
}

function unavailable(): never {
  throw new Error('Service selection is unavailable or changed');
}

function providerModelId(providerId: string, value?: string) {
  if (!isUniqueModelId(value)) return value;
  const model = parseUniqueModelId(UniqueModelIdSchema.parse(value));
  if (model.providerId !== providerId) unavailable();
  return model.modelId;
}

function publicEndpoint(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    unavailable();
  return url;
}

export function createServiceSetup(deps: Dependencies): ServiceSetup {
  const { providers, servers, mcp } = deps;

  function assertPending({ plan, approvalId }: ServiceApproval, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (
      plan.profileId !== getActiveProfile().id ||
      !deepEqual(deps.pending(plan.sessionId, approvalId), plan)
    )
      unavailable();
  }

  async function providerState(id: string, modelId?: string) {
    if (!editionCapabilities().providerSettings || id === CLOUD_PROVIDER_ID) unavailable();
    const entry = (await providers.listCatalog()).find((item) => item.id === id);
    const preset = providers.getPresetPreview(id);
    if (!entry || !preset || preset.authType !== 'api-key') unavailable();
    const status = entry.isInstalled ? await providers.getSetupStatus(id) : undefined;
    const provider = status?.provider ?? preset;
    // Preset login and key links must never be routed to an edited proxy.
    if (
      provider.presetProviderId !== preset.presetProviderId ||
      provider.defaultChatEndpoint !== preset.defaultChatEndpoint ||
      !deepEqual(provider.endpointConfigs, preset.endpointConfigs) ||
      provider.authType !== preset.authType
    )
      unavailable();
    const destination = publicEndpoint(getBaseUrl(preset)).origin;
    const issue = status ? status.issue : getProviderConfigurationIssue(preset, []);
    if (issue && issue !== 'missing-oauth' && issue !== 'missing-api-key') unavailable();
    const capabilities = providers.accounts.getCapabilities(preset);
    const signIn = !!issue && capabilities.signIn;
    const key = issue === 'missing-api-key';
    if (issue && !signIn && !key) unavailable();
    const model =
      modelId && status ? await deps.modelData.getById(createUniqueModelId(id, modelId)) : null;
    const ready =
      !!status?.hasModels && !issue && provider.isEnabled && (!modelId || !!model?.isEnabled);
    const keyUrl = preset.websites?.apiKey ?? preset.websites?.official;
    const step: ServiceStep =
      model && !model.isEnabled
        ? { type: 'model-unavailable', reason: 'disabled' }
        : ready
          ? { type: 'ready' }
          : {
              type: 'provider',
              signIn,
              key,
              capabilities,
              authorized: !issue,
              ...(provider.modelListSource === 'registry' ? { localCatalog: true } : {}),
              ...(key && keyUrl?.startsWith('https://') ? { keyUrl } : {}),
            };
    return {
      step,
      destination,
      provider,
      installed: !!status,
      hasModels: !!status?.hasModels,
      model,
    };
  }

  function plugin(id: string) {
    return deps.plugins().find((entry) => entry.id === id) ?? unavailable();
  }

  async function pluginServer(id: string) {
    const connection = (await deps.connections()).find((item) => item.pluginId === id);
    if (!connection) return;
    if (connection.authorization?.status === 'needs-reauthorization') return;
    if (connection.authorization && connection.authorization.status !== 'connected') unavailable();
    return (await servers.list()).items.find(
      (item) =>
        item.id === connection.serverId && item.origin === 'builtin' && item.builtinId === id,
    );
  }

  async function remote(target: string) {
    const byUrl = target.startsWith('https://');
    const endpoint = byUrl ? publicEndpoint(target) : undefined;
    const { items } = await servers.list();
    const matches = items.filter(
      (item): item is RemoteMcpServer =>
        item.origin !== 'builtin' &&
        (endpoint ? new URL(item.endpointUrl).href === endpoint.href : item.id === target),
    );
    const existing = matches[0];
    if (matches.length > 1 || existing?.isManaged || (!existing && !endpoint)) unavailable();
    const url = endpoint ?? publicEndpoint(existing.endpointUrl);
    if (existing) return { existing, url, name: existing.name };
    const names = new Set(items.map((item) => item.name));
    let name = url.host;
    for (let suffix = 2; names.has(name); suffix++) name = url.host + ' (' + suffix + ')';
    return { existing, url, name };
  }

  async function plan(
    { kind, target, model_id }: ServiceChoice,
    sessionId: string,
  ): Promise<ServicePlan> {
    if (!target) unavailable();
    const base = { profileId: getActiveProfile().id, sessionId, kind, target };
    if (kind === 'provider') {
      const modelId = providerModelId(target, model_id);
      const state = await providerState(target, modelId);
      return {
        ...base,
        name: state.provider.name,
        destination: state.destination,
        ...(modelId ? { modelId } : {}),
      };
    }
    if (kind === 'plugin') {
      const entry = plugin(target);
      return { ...base, name: entry.id, destination: publicEndpoint(entry.links.website).origin };
    }
    const { existing, url, name } = await remote(target);
    return {
      ...base,
      name,
      destination: url.origin,
      ...(existing ? { revision: existing.updatedAt } : {}),
    };
  }

  async function inspect(approval: ServiceApproval): Promise<ServiceStep> {
    assertPending(approval);
    const { kind, target, modelId, destination, revision } = approval.plan;
    let step: ServiceStep;
    if (kind === 'provider') {
      const state = await providerState(target, modelId);
      if (destination !== state.destination) unavailable();
      step = state.step;
    } else if (kind === 'plugin') {
      const entry = plugin(target);
      if (publicEndpoint(entry.links.website).origin !== destination) unavailable();
      const connected = await pluginServer(target);
      step = !connected
        ? { type: 'plugin', entry }
        : connected.isEnabled
          ? { type: 'ready' }
          : {
              type: 'enable-plugin',
              entry,
              serverId: connected.id,
              revision: connected.updatedAt,
            };
    } else {
      const { existing, url } = await remote(target);
      if (url.origin !== destination) unavailable();
      // An enabled server may have been saved before the first sign-in.
      const verified =
        existing?.isEnabled &&
        (await mcp.listTools(existing.id).then(
          () => true,
          () => false,
        ));
      if (verified) step = { type: 'ready' };
      else {
        if (existing?.updatedAt !== revision) unavailable();
        const renewal = existing?.oauth
          ? 'oauth'
          : Object.keys(existing?.headers ?? {}).length
            ? 'headers'
            : undefined;
        step = {
          type: 'mcp',
          canAuthorize: renewal !== 'headers',
          ...(renewal ? { renewal } : {}),
        };
      }
    }
    assertPending(approval);
    return step;
  }

  async function prepareProvider(approval: ServiceApproval, signal: AbortSignal) {
    const { kind, target, modelId, destination } = approval.plan;
    if (kind !== 'provider') unavailable();
    assertPending(approval, signal);
    let state = await providerState(target, modelId);
    if (state.destination !== destination) unavailable();
    assertPending(approval, signal);
    if (!state.installed) {
      await providers.importPreset(target);
      state = await providerState(target, modelId);
      if (state.destination !== destination || !state.installed) unavailable();
      assertPending(approval, signal);
    }
    return state;
  }

  async function prepareRemote(approval: ServiceApproval, signal: AbortSignal) {
    assertPending(approval, signal);
    const { kind, target, destination, revision } = approval.plan;
    if (kind !== 'mcp') unavailable();
    const { existing, url, name } = await remote(target);
    if (url.origin !== destination || existing?.updatedAt !== revision) unavailable();
    assertPending(approval, signal);
    return { existing, name, endpointUrl: existing?.endpointUrl ?? url.href };
  }

  return {
    plan,
    inspect,
    async prepareSignIn(approval, signal) {
      const { provider, step } = await prepareProvider(approval, signal);
      if (step.type !== 'provider' || !step.signIn || provider.apiKeys.length) unavailable();
      return { id: provider.id };
    },
    async configureProvider(approval, signal, key) {
      const { target, modelId } = approval.plan;
      let state = await prepareProvider(approval, signal);
      if (state.step.type === 'ready') return;
      if (state.step.type !== 'provider') unavailable();
      let preview: ModelPullResult | undefined;
      if (key !== undefined) {
        if (!state.step.key || !key.trim()) unavailable();
        // Even an already installed model says nothing about the submitted credential.
        preview = await deps.models.pull(target, signal, {
          provider: state.provider,
          apiKey: key.trim(),
        });
        assertPending(approval, signal);
        await deps.providerData.update(
          target,
          { apiKeys: [{ id: '', key: key.trim(), isEnabled: true }] },
          state.provider,
          () => assertPending(approval, signal),
        );
        state = await prepareProvider(approval, signal);
      }
      if (state.step.type === 'ready') return;
      if (state.step.type !== 'provider' || !state.step.authorized) unavailable();
      if (modelId ? !state.model : !state.hasModels) {
        const result = preview ?? (await deps.models.pull(target, signal));
        assertPending(approval, signal);
        if (result.status === 'changes') {
          const added = result.preview.added.filter((item) => item.providerId === target);
          const toAdd = modelId
            ? added.filter((item) => item.modelId === modelId)
            : selectInitialModelsToAutoAdd(added);
          if (toAdd.length) await deps.models.reconcile(target, { toAdd });
        }
      }
      assertPending(approval, signal);
      const fresh = await providerState(target, modelId);
      assertPending(approval, signal);
      if (modelId && !fresh.model?.isEnabled) return 'model-unavailable';
      if (!fresh.hasModels) unavailable();
      await providers.enable(target);
    },
    async connectMcp(approval, signal, credential) {
      const { existing, endpointUrl, name } = await prepareRemote(approval, signal);
      if (existing?.isEnabled && !credential) {
        await mcp.listTools(existing.id, { force: true });
        return;
      }
      let headers = existing?.headers;
      if (credential) {
        if (existing?.oauth) unavailable();
        const value = credential.value.trim();
        if (!value) unavailable();
        if (credential.type === 'bearer') {
          if (/\s/.test(value)) unavailable();
          headers = { Authorization: 'Bearer ' + value };
        } else {
          const parsed = parseMcpHeaders(value);
          if (
            !parsed.ok ||
            Object.keys(parsed.value).length !==
              value.split(/\r?\n/).filter((line) => line.trim()).length ||
            Object.keys(parsed.value).some((name) =>
              /^(?:host|cookie|proxy-authorization)$/i.test(name),
            )
          )
            unavailable();
          headers = parsed.value;
        }
      }
      await mcp.verifyToolAccess({ endpointUrl, headers, oauth: existing?.oauth }, signal);
      assertPending(approval, signal);
      if (existing) {
        await deps.mutations.updateServer(
          existing.id,
          { isEnabled: true, ...(credential ? { headers } : {}) },
          { expectedUpdatedAt: existing.updatedAt, check: () => assertPending(approval, signal) },
        );
      } else {
        await deps.mutations.createServer({ endpointUrl, name, headers, isEnabled: true }, () =>
          assertPending(approval, signal),
        );
      }
    },
    async enablePlugin(approval, signal) {
      const current = await inspect(approval);
      if (current.type !== 'enable-plugin') unavailable();
      assertPending(approval, signal);
      await deps.mutations.updateServer(
        current.serverId,
        { isEnabled: true },
        { expectedUpdatedAt: current.revision, check: () => assertPending(approval, signal) },
      );
    },
    async beginMcpLogin(approval, signal) {
      const { existing, endpointUrl, name } = await prepareRemote(approval, signal);
      if (!existing?.oauth && Object.keys(existing?.headers ?? {}).length) unavailable();
      return mcp.beginOAuth(
        {
          serverId: existing?.id,
          endpointUrl,
          name,
          ...(existing?.oauth
            ? { headers: existing.headers, clientId: existing.oauth.clientId }
            : {}),
        },
        { expectedUpdatedAt: existing?.updatedAt, check: () => assertPending(approval, signal) },
      );
    },
    // Approving a generic decision by itself cannot write anything or synthesize success.
    async receipt({ kind, target, model_id }, signal) {
      signal.throwIfAborted();
      if (!target) {
        if (kind === 'provider')
          return {
            ids: editionCapabilities().providerSettings
              ? (await providers.listCatalog())
                  .filter((item) => item.id !== CLOUD_PROVIDER_ID)
                  .map((item) => item.id)
              : [],
          };
        if (kind === 'plugin') return { ids: deps.plugins().map((entry) => entry.id) };
        return {
          ids: (await servers.list()).items
            .filter((item) => item.origin !== 'builtin' && !item.isManaged)
            .map((item) => item.id),
        };
      }
      const incomplete = { status: 'not_connected', kind };
      if (kind === 'provider') {
        const modelId = providerModelId(target, model_id);
        const state = await providerState(target, modelId);
        if (
          modelId &&
          (state.step.type === 'model-unavailable' ||
            (state.step.type === 'provider' && state.step.authorized && !state.model))
        ) {
          return {
            ...incomplete,
            id: target,
            model_id: modelId,
            reason: state.model ? 'model_disabled' : 'model_unavailable',
            next: 'Suggest other models for this provider. Ask before switching. Do not request credentials.',
          };
        }
        return state.step.type === 'ready'
          ? {
              kind,
              id: target,
              status: 'configured',
              models_available: true,
              ...(modelId ? { model_id: modelId } : {}),
              inference_tested: false,
              ...(state.provider.modelListSource === 'registry'
                ? { catalog_source: 'registry', credential_verified: false }
                : {}),
            }
          : incomplete;
      }
      const saved =
        kind === 'plugin' ? await pluginServer(target) : (await remote(target)).existing;
      if (!saved?.isEnabled) return incomplete;
      signal.throwIfAborted();
      const tools = await mcp.listTools(saved.id);
      return {
        kind,
        server_id: saved.id,
        status: 'connected',
        tool_count: tools.length,
        catalog: 'next_turn',
        binding_changed: false,
      };
    },
  };
}
