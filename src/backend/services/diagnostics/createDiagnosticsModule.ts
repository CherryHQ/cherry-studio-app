import { findMobileProvider } from '@/backend/data/services/mobileProviderCatalog';
import type { ModelService } from '@/backend/data/services/model';
import type { ProviderService } from '@/backend/data/services/provider';
import { createHttpClient, isHttpError } from '@/backend/services/http';
import { getProviderConfigurationIssue } from '@/backend/services/providers/providerConfiguration';
import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import {
  DiagnosticFeedbackContextSchema,
  isRemoteExecutionSource,
  type DiagnosticsModule,
  type DiagnosticFeedbackContext,
} from '@/shared/contracts/diagnostics';
import {
  DIAGNOSTIC_PLUGIN_LIMIT,
  DiagnosticSessionError,
  type DiagnosticSession,
  type DiagnosticCheck,
  type DiagnosticReport,
  type DiagnosticAgent,
  type DiagnosticConfiguration,
  type DiagnosticEndpointCheck,
  type DiagnosticEndpointScope,
  type DiagnosticPlugins,
} from '@/shared/contracts/diagnosticSession';
import type { McpServerRuntimeSummary } from '@/shared/contracts/mcp';
import type { McpServer } from '@/shared/data/types/mcpServer';
import { createUniqueModelId, type Model } from '@/shared/data/types/model';
import type { AuthConfig, Provider } from '@/shared/data/types/provider';
import {
  diagnosticIdentifier,
  diagnosticModelIdentifier,
} from '@/shared/utils/diagnosticIdentifier';
import { isTextGenerationModel } from '@/shared/utils/modelPurpose';

import { readDiagnosticLogSummary } from './diagnosticLogSummary';

type Dependencies = {
  bundle: Pick<DiagnosticsModule, 'uploadBundle' | 'getReportStatus'>;
  agent: DiagnosticAgent;
  resolveConnection(provider: Provider, model: Model): { baseUrl: string };
  resolveServiceUrl(baseUrl: string, auth: AuthConfig | null): string;
  model: Pick<ModelService, 'getById'>;
  provider: Pick<ProviderService, 'getByProviderId' | 'listApiKeys' | 'getAuthConfig'>;
  language(): string;
  oauthSignedIn(provider: Provider): Promise<boolean>;
  listServers(query: { isEnabled: boolean }): Promise<{ items: McpServer[] }>;
  getCachedConnectionStates(
    servers: readonly McpServer[],
  ): Record<string, McpServerRuntimeSummary['state']>;
  applicationData(
    context: DiagnosticFeedbackContext,
    signal: AbortSignal,
  ): Promise<{ missingCount: number }>;
  runtimeStorage(signal: AbortSignal): Promise<'ready' | 'not_initialized' | 'failed'>;
};

async function readPluginFacts(deps: Dependencies): Promise<DiagnosticPlugins> {
  const { items } = await deps.listServers({ isEnabled: true });
  const selected = items.slice(0, DIAGNOSTIC_PLUGIN_LIMIT);
  const states = deps.getCachedConnectionStates(selected);
  const connections = selected.map((server) => ({ state: states[server.id] ?? 'disabled' }));
  return {
    enabledCount: items.length,
    connectedCount: connections.filter((entry) => entry.state === 'connected').length,
    truncated: selected.length < items.length,
    connections,
  };
}

type Target = {
  model: Model;
  provider: Provider;
  fingerprint: string;
  issue: ReturnType<typeof getProviderConfigurationIssue> | 'disabled-provider';
  endpoint?: URL;
};

/** Classify whether the resolved service host is a catalog default without disclosing hostnames to AI. */
function classifyDiagnosticEndpointScope(target: Target | undefined): DiagnosticEndpointScope {
  if (!target) return 'missing';
  if (!target.endpoint) return target.issue === 'invalid-endpoint' ? 'invalid' : 'missing';
  if (target.provider.id === CLOUD_PROVIDER_ID) return 'default';
  const host = target.endpoint.hostname.toLowerCase();
  if (
    target.provider.authType === 'iam-gcp' &&
    (host === 'aiplatform.googleapis.com' || host.endsWith('-aiplatform.googleapis.com'))
  )
    return 'default';
  const catalog = findMobileProvider(target.provider.id);
  if (catalog?.endpointConfigs) {
    for (const config of Object.values(catalog.endpointConfigs)) {
      if (!config?.baseUrl) continue;
      try {
        if (new URL(config.baseUrl).hostname.toLowerCase() === host) return 'default';
      } catch {
        continue;
      }
    }
  }
  return 'custom';
}

/** Bootstrap owns admission; each diagnostic sheet owns its cancellable session. */
export function createDiagnosticsModule(dependencies: Dependencies) {
  const sessions = new Set<DiagnosticSession>();
  let stopped = false;
  const module: DiagnosticsModule = {
    uploadBundle: (input) => dependencies.bundle.uploadBundle(input),
    getReportStatus: (id, signal) => dependencies.bundle.getReportStatus(id, signal),
    createSession(input) {
      if (stopped) throw new DiagnosticSessionError('unavailable');
      const context = DiagnosticFeedbackContextSchema.parse(input);
      const session = createSession(dependencies, context, () => sessions.delete(session));
      sessions.add(session);
      return session;
    },
  };
  return {
    module,
    async dispose() {
      stopped = true;
      await Promise.all([...sessions].map((session) => session.dispose()));
    },
  };
}

function createSession(
  deps: Dependencies,
  context: DiagnosticFeedbackContext,
  release: () => void,
): DiagnosticSession {
  let bound: Target | undefined;
  let report: DiagnosticReport | undefined;
  let running: { controller: AbortController; promise: Promise<unknown> } | undefined;
  let disposed = false;

  async function loadTarget(signal: AbortSignal, id?: string): Promise<Target | undefined> {
    signal.throwIfAborted();
    const selected =
      id ??
      (context.providerId && context.modelId
        ? createUniqueModelId(context.providerId, context.modelId)
        : null);
    signal.throwIfAborted();
    if (!selected || isRemoteExecutionSource(context.executionSource)) return undefined;
    const model = await raceAbort(deps.model.getById(selected), signal);
    if (!model) return undefined;
    signal.throwIfAborted();
    const provider = await raceAbort(deps.provider.getByProviderId(model.providerId), signal);
    signal.throwIfAborted();
    const [{ keys }, auth, signedIn] = await raceAbort(
      Promise.all([
        deps.provider.listApiKeys(provider.id),
        deps.provider.getAuthConfig(provider.id),
        deps.oauthSignedIn(provider),
      ]),
      signal,
    );
    signal.throwIfAborted();
    let connection = { baseUrl: '' };
    let endpoint: URL | undefined;
    try {
      connection = deps.resolveConnection(provider, model);
      const parsed = new URL(deps.resolveServiceUrl(connection.baseUrl, auth));
      if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password)
        endpoint = parsed;
    } catch {
      /* Invalid or non-HTTP endpoints remain configuration evidence. */
    }
    return {
      model,
      provider,
      endpoint,
      fingerprint: JSON.stringify({ model, provider, keys, auth, signedIn }),
      issue: !provider.isEnabled
        ? 'disabled-provider'
        : getProviderConfigurationIssue(provider, keys, auth, signedIn, connection),
    };
  }

  async function assertCurrent(signal: AbortSignal) {
    signal.throwIfAborted();
    if (report && Date.now() - Date.parse(report.checkedAt) > 5 * 60 * 1000)
      throw new DiagnosticSessionError('stale');
    if (bound) {
      const current = await loadTarget(signal, bound.model.id);
      signal.throwIfAborted();
      if (!current || current.fingerprint !== bound.fingerprint)
        throw new DiagnosticSessionError('stale');
    }
  }

  function operation<T>(
    action: (signal: AbortSignal) => Promise<T>,
    timeoutMs = 30000,
  ): Promise<T> {
    if (disposed) return Promise.reject(new DiagnosticSessionError('cancelled'));
    if (running) return Promise.reject(new DiagnosticSessionError('busy'));
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const promise = Promise.resolve()
      .then(() => action(controller.signal))
      .catch((error: unknown) => {
        if (controller.signal.aborted)
          throw new DiagnosticSessionError(timedOut ? 'timeout' : 'cancelled');
        if (error instanceof DiagnosticSessionError) throw error;
        throw new DiagnosticSessionError('unavailable');
      })
      .finally(() => {
        clearTimeout(timer);
        if (running?.controller === controller) running = undefined;
      });
    running = { controller, promise };
    return promise;
  }

  async function endpointCheck(signal: AbortSignal): Promise<DiagnosticEndpointCheck> {
    await assertCurrent(signal);
    if (!bound?.endpoint) return { id: 'endpoint', status: 'skipped', issue: 'configuration' };
    const start = performance.now();
    const client = createHttpClient({
      baseUrl: bound.endpoint.origin,
      statusPolicy: 'all',
      timeoutMs: 8000,
    });
    try {
      const response = await client.request({
        method: 'GET',
        path: '/',
        logPath: '/diagnostic-probe',
        credentials: 'omit',
        redirect: 'error',
        responseType: 'text',
        maxResponseBytes: 4096,
        signal,
      });
      return {
        id: 'endpoint',
        status: 'pass',
        facts: { httpStatus: response.status, latencyMs: Math.round(performance.now() - start) },
      };
    } catch (error) {
      signal.throwIfAborted();
      if (isHttpError(error) && error.status)
        return { id: 'endpoint', status: 'pass', facts: { httpStatus: error.status } };
      return {
        id: 'endpoint',
        status: 'fail',
        issue: isHttpError(error) && error.kind === 'timeout' ? 'timeout' : 'network',
      };
    }
  }

  function store(check: DiagnosticCheck) {
    if (!report) throw new DiagnosticSessionError('unavailable');
    report = {
      ...report,
      checks: [...report.checks.filter((item) => item.id !== check.id), check],
    };
    return report;
  }

  return {
    check(options = {}) {
      return operation(async (signal) => {
        bound = undefined;
        report = { checkedAt: new Date().toISOString(), context, checks: [] };
        const publish = (check: DiagnosticCheck) => {
          signal.throwIfAborted();
          store(check);
          options.onCheck?.(check);
        };
        const inspect = async (
          id: DiagnosticCheck['id'],
          read: (checkSignal: AbortSignal) => Promise<DiagnosticCheck>,
        ) => {
          publish({ id, status: 'pending' });
          const timeout = new AbortController();
          const linked = linkAbortSignals([signal, timeout.signal]);
          const timer = setTimeout(() => timeout.abort(), 8000);
          try {
            const result = await raceAbort(read(linked.signal), linked.signal);
            publish(result);
          } catch {
            signal.throwIfAborted();
            publish({
              id,
              status: 'error',
              issue: timeout.signal.aborted ? 'timeout' : 'unavailable',
            });
          } finally {
            clearTimeout(timer);
            linked.dispose();
          }
        };
        const configuration = inspect('model', async (checkSignal) => {
          const target = await loadTarget(checkSignal);
          checkSignal.throwIfAborted();
          bound = target;
          if (target)
            report = {
              ...report!,
              target: {
                uniqueModelId: target.model.id,
                providerId: target.provider.id,
                modelId: target.model.modelId,
                providerName: target.provider.name,
                modelName: target.model.name,
                endpointHost: target.endpoint?.hostname,
                configurationIssue: target.issue ?? undefined,
              },
            };
          return {
            id: 'model',
            status: target ? (target.issue ? 'fail' : 'pass') : 'skipped',
            issue: !target
              ? isRemoteExecutionSource(context.executionSource)
                ? 'remote'
                : 'missing_model'
              : target.issue
                ? 'configuration'
                : undefined,
          };
        });
        const tasks = [
          configuration,
          inspect('data', async (checkSignal) => {
            const facts = await deps.applicationData(context, checkSignal);
            return {
              id: 'data',
              status: facts.missingCount ? 'fail' : 'pass',
              issue: facts.missingCount ? 'data' : undefined,
              facts,
            };
          }),
          inspect('runtime', async (checkSignal) => {
            const state = await deps.runtimeStorage(checkSignal);
            return {
              id: 'runtime',
              status:
                state === 'not_initialized' ? 'skipped' : state === 'failed' ? 'fail' : 'pass',
              issue:
                state === 'not_initialized'
                  ? 'not_initialized'
                  : state === 'failed'
                    ? 'runtime'
                    : undefined,
            };
          }),
        ];
        tasks.push(configuration.then(() => inspect('endpoint', endpointCheck)));
        await Promise.all(tasks);
        signal.throwIfAborted();
        return report!;
      });
    },
    diagnose(modelId, onEvidence) {
      return operation(async (signal) => {
        if (!report) throw new DiagnosticSessionError('unavailable');
        await assertCurrent(signal);
        const model = await raceAbort(deps.model.getById(modelId), signal);
        signal.throwIfAborted();
        if (!model || !isTextGenerationModel(model))
          throw new DiagnosticSessionError('unsupported_model');
        const configuration = (): DiagnosticConfiguration => ({
          provider: diagnosticIdentifier(bound?.provider.id) ?? null,
          model: diagnosticModelIdentifier(bound?.model.modelId) ?? null,
          endpointScope: classifyDiagnosticEndpointScope(bound),
          configurationIssue: bound?.issue ?? null,
          remoteExecution: isRemoteExecutionSource(context.executionSource),
        });
        return deps.agent.run({
          model,
          signal,
          language: deps.language(),
          onEvidence,
          context: {
            configuration: configuration(),
            checks: report.checks,
            incident: context.error ?? null,
          },
          facts: {
            configuration: async (toolSignal) => {
              await assertCurrent(toolSignal);
              return configuration();
            },
            endpoint: endpointCheck,
            plugins: async (toolSignal) => {
              toolSignal.throwIfAborted();
              return readPluginFacts(deps);
            },
            logs: (toolSignal) => readDiagnosticLogSummary(context, toolSignal),
          },
        });
      }, deps.agent.timeoutMs);
    },
    cancel() {
      running?.controller.abort();
    },
    async dispose() {
      disposed = true;
      running?.controller.abort();
      await running?.promise.catch(() => undefined);
      release();
      bound = undefined;
      report = undefined;
    },
  };
}
