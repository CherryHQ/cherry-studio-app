import { BrowserPluginAuthorizationRuntime } from '../../authorization/BrowserPluginAuthorizationRuntime';
import type { PluginAuthorizationStore } from '../../authorization/pluginAuthorization';
import type { RecordPluginOperation } from '../../pluginDiagnostics';
import {
  NotionUserCredentialSchema,
  type NotionApplication,
  type NotionUserCredential,
} from './notionCredentials';
import { notionOauth } from './notionOauth';

export class NotionAuthorizationRuntime extends BrowserPluginAuthorizationRuntime<
  NotionApplication,
  NotionUserCredential['tokens'],
  NotionUserCredential['account']
> {
  constructor(store: PluginAuthorizationStore, diagnostics?: RecordPluginOperation) {
    super(
      store,
      {
        name: 'Notion',
        getApplication: (store, signal) => notionOauth.getApplication(store, signal),
        oauth: notionOauth,
        parseCredential: (value) => NotionUserCredentialSchema.safeParse(value),
        accountLabel: (account) => account.label,
        managementUrl: () => 'https://www.notion.so/profile/connections',
      },
      diagnostics,
    );
  }
}
