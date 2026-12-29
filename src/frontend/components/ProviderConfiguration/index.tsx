import { FormPage } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';

import { PolicyEditable, PolicyGroup } from '@/frontend/components/Policy';
import { useI18n } from '@/frontend/i18n';
import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';

import { ProviderAccountSection } from './components/ProviderAccountSection';
import { ProviderAddressSection } from './components/ProviderAddressSection';
import { ProviderApiKeysSection } from './components/ProviderApiKeysSection';
import { ProviderConnectionTestSection } from './components/ProviderConnectionTestSection';
import { ProviderIdentitySection } from './components/ProviderIdentitySection';
import { ProviderOidcSection } from './components/ProviderOidcSection';
import { ProviderVertexAuthSection } from './components/ProviderVertexAuthSection';
import { isVertexAuthConfigured } from './utils/providerVertexAuth';

/**
 * The scroll view mounts before `value` lands, so the native header keeps its inset.
 */
export function ProviderConfiguration({
  bottomAction,
  footer,
  header,
  testID,
  value,
}: {
  bottomAction?: ReactNode;
  footer?: ReactNode;
  header?: ReactNode;
  testID?: string;
  value: ProviderConfigurationValue | undefined;
}) {
  const { t } = useI18n();
  return (
    <FormPage.Sortable
      testID={testID}
      header={header}
      footer={bottomAction}
      loading={!value}
      loadingLabel={t('settings.provider.loading')}
    >
      {value ? <ProviderSections footer={footer} value={value} /> : null}
    </FormPage.Sortable>
  );
}

/**
 * The sections in their fixed order. An organization's provider gathers what it owns, the keys and
 * addresses, into one locked group; checking the connection stays outside because it changes
 * nothing.
 */
function ProviderSections({
  footer,
  value,
}: {
  footer?: ReactNode;
  value: ProviderConfigurationValue;
}) {
  const identity = <ProviderIdentitySection value={value} />;
  const apiKeys = value.apiKeys ? (
    <ProviderApiKeysSection apiKeys={value.apiKeys} value={value} />
  ) : null;
  const vertexAuth = value.vertexAuth ? (
    <ProviderVertexAuthSection auth={value.vertexAuth} disabled={value.isBusy} />
  ) : null;
  const oidc = value.oidc ? (
    <ProviderOidcSection
      disabled={value.isBusy}
      oidc={value.oidc}
      redirectUrl={value.account?.capabilities.redirectUrl}
      signedIn={value.account?.signedIn}
    />
  ) : null;
  const address = <ProviderAddressSection value={value} />;
  const connectionTest =
    value.models && (value.apiKeys || value.account?.signedIn || value.vertexAuth) ? (
      <ProviderConnectionTestSection
        key={`${value.providerId}:${value.connectionKey ?? ''}`}
        credentials={
          value.vertexAuth
            ? { kind: 'service-account', ready: isVertexAuthConfigured(value.vertexAuth.config) }
            : value.account?.signedIn
              ? { kind: 'account' }
              : {
                  kind: 'api-key',
                  keys: value.apiKeys ?? [],
                  optional: value.provider?.authOptional ?? false,
                }
        }
        disabled={value.isBusy}

        providerId={value.providerId}
      />
    ) : null;

  return (
    <PolicyEditable
      fallback={
        <>
          {identity}
          <PolicyGroup>
            {apiKeys}
            {vertexAuth}
            {oidc}
            {address}
          </PolicyGroup>
          {connectionTest}
          {footer}
        </>
      }
      field="provider"
    >
      {identity}
      {value.account ? (
        <ProviderAccountSection
          account={value.account}
          providerId={value.providerId}
          providerName={value.name}
        />
      ) : null}
      {apiKeys}
      {vertexAuth}
      {oidc}
      {connectionTest}
      {address}
      {footer}
    </PolicyEditable>
  );
}

export { useNewProviderConfiguration } from './hooks/useNewProviderConfiguration';
export { useSavedProviderConfiguration } from './hooks/useSavedProviderConfiguration';
export type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';
export {
  createProviderConfigurationValues,
  providerDefaultEndpointNeedsRepair,
} from './utils/providerConfigurationValues';
