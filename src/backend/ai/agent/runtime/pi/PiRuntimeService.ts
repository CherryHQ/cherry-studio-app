import type { LanguageServingSupport } from '@/backend/ai/provider/systemModelSupport';
import { application } from '@/backend/core/application';
import { BaseService, DependsOn, Injectable, Phase, ServicePhase } from '@/backend/core/lifecycle';
import type { CloudRefreshMode } from '@/shared/contracts/cloud';
import { isOpenAiOidcProvider } from '@/shared/data/providerOAuth';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import type {
  AgentRuntime,
  AgentRuntimeSession,
  RuntimeDescriptor,
  RuntimeModel,
  RuntimeModelPreflight,
  RuntimeTextGenerator,
} from '../types';
import { generatePiText } from './generatePiText';
import { PiDurableAgentRuntime } from './PiDurableAgentRuntime';
import { supportsPiLanguageModel } from './piLanguageBinding';
import { PiModelProbeRuntime } from './PiModelProbeRuntime';
import { createPiModelResolver } from './piModelResolver';
import type { PiRuntimeDependencies } from './piModelTypes';
import { listBearerModels, listPiOAuthModels } from './piOAuthModels';
import { PiProviderAccountAdapter } from './PiProviderAccountAdapter';

/**
 * The composition-root binding of the Agent Runtime contract to Pi.
 *
 * This service is the only place that names a concrete Runtime. Replacing the
 * Runtime means adding an implementation directory and re-pointing the
 * `AgentRuntime` registration; consumers depend on the `AgentRuntime` contract
 * and never construct a Runtime themselves. It also answers language serving
 * support, so system model support swaps together with the Runtime.
 */
@Injectable('AgentRuntime')
@DependsOn(['ProviderAccountRuntime', 'VertexAuthClient'])
@ServicePhase(Phase.PostReady)
export class PiRuntimeService
  extends BaseService
  implements AgentRuntime, LanguageServingSupport, RuntimeTextGenerator
{
  private durableRuntime?: PiDurableAgentRuntime;
  private modelProbeRuntime?: PiModelProbeRuntime;
  private providerAccountAdapter?: PiProviderAccountAdapter;
  private modelDependencies?: PiRuntimeDependencies;

  private get dependencies(): PiRuntimeDependencies {
    return (this.modelDependencies ??= createPiModelResolver({
      resolveAuth: (provider, signal) => this.providerAccounts.resolveAuth(provider, signal),
      getAccessToken: (provider, signal, rejectedToken) =>
        application.get('ProviderAccountRuntime').getAccessToken(provider, signal, rejectedToken),
    }));
  }

  private get cloudAutoPort() {
    return {
      getState: () => application.get('CloudRuntime').getState(),
      refreshAutoPolicy: (mode?: CloudRefreshMode) =>
        application.get('CloudRuntime').refreshAutoPolicy(mode),
      getAutoIdentityKey: () => application.get('CloudRuntime').getAutoIdentityKey(),
      getAutoModelEpoch: () => application.get('CloudRuntime').getAutoModelEpoch(),
    };
  }

  get conversations(): PiDurableAgentRuntime {
    return (this.durableRuntime ??= new PiDurableAgentRuntime(this.dependencies, undefined, {
      cloud: this.cloudAutoPort,
    }));
  }

  get providerAccounts(): PiProviderAccountAdapter {
    return (this.providerAccountAdapter ??= new PiProviderAccountAdapter());
  }

  async listAuthenticatedModels(provider: Provider, signal: AbortSignal) {
    if (isOpenAiOidcProvider(provider)) {
      const accounts = application.get('ProviderAccountRuntime');
      const token = (await accounts.getAccessToken(provider, signal)) ?? '';
      try {
        return await listBearerModels(provider, token, signal);
      } catch (error) {
        if (!(error instanceof Error && 'statusCode' in error && error.statusCode === 401))
          throw error;
        const renewed = await accounts
          .getAccessToken(provider, signal, token)
          .catch(() => undefined);
        if (!renewed || renewed === token) throw error;
        return listBearerModels(provider, renewed, signal);
      }
    }
    const auth = await this.providerAccounts.resolveAuth(provider, signal);
    return auth ? listPiOAuthModels(provider, auth, signal) : undefined;
  }

  generateText(...args: Parameters<RuntimeTextGenerator['generateText']>) {
    return generatePiText(this.dependencies, args[0], args[1], this.cloudAutoPort);
  }

  get descriptor(): RuntimeDescriptor {
    return this.conversations.descriptor;
  }

  preflightModel(model: RuntimeModel): Promise<RuntimeModelPreflight> {
    return Promise.resolve(this.dependencies.preflightModel(model));
  }

  open(): Promise<AgentRuntimeSession> {
    // Probes retain their isolated, non-persistent session contract.
    this.modelProbeRuntime ??= new PiModelProbeRuntime(this.dependencies);
    return this.modelProbeRuntime.open();
  }

  supportsLanguageModel(provider: Provider, model: Model): boolean {
    return supportsPiLanguageModel(provider, model);
  }
}
