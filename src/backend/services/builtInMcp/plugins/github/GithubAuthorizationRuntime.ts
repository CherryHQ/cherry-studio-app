import { PluginError } from '@/shared/contracts/plugins';

import { BrowserPluginAuthorizationRuntime } from '../../authorization/BrowserPluginAuthorizationRuntime';
import type { PluginAuthorizationStore } from '../../authorization/pluginAuthorization';
import type { RecordPluginOperation } from '../../pluginDiagnostics';
import { GithubUserCredentialSchema, type GithubUserCredential } from './githubCredentials';
import { getGithubApplication, githubOauth, type GithubApplication } from './githubOauth';

const managementUrl = (application: GithubApplication) =>
  `https://github.com/settings/connections/applications/${application.clientId}`;

export class GithubAuthorizationRuntime extends BrowserPluginAuthorizationRuntime<
  GithubApplication,
  GithubUserCredential['tokens'],
  GithubUserCredential['account']
> {
  constructor(store: PluginAuthorizationStore, diagnostics?: RecordPluginOperation) {
    super(
      store,
      {
        name: 'GitHub',
        getApplication: () => {
          const application = getGithubApplication();
          if (!application)
            throw new PluginError('unavailable', 'GitHub application is not configured.');
          return application;
        },
        oauth: githubOauth,
        parseCredential: (value) => GithubUserCredentialSchema.safeParse(value),
        accountLabel: (account) => account.login,
        managementUrl,
      },
      diagnostics,
    );
  }

  async prepareRevocation(id: string) {
    const credential = GithubUserCredentialSchema.parse(
      (await this.store.getGrant(id))?.credential,
    );
    return {
      managementUrl: managementUrl(credential.application),
      revoke: (signal: AbortSignal) =>
        githubOauth.revoke(credential.application, credential.tokens.accessToken, signal),
    };
  }
}
