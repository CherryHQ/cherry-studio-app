import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import { Button, Section, Spinner, Typography } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { useProviderAccount } from '@/frontend/appShell/account';
import type { ProviderConfigurationAccount } from '@/frontend/types/providerConfiguration';
import type { ProviderAccountStatus } from '@/shared/contracts';

import { ProviderSignInPromptRow } from '../../ProviderAccount/ProviderSignInPromptRow';

/**
 * Signing in to the provider's account, shown as rows like the rest of the page. Signed
 * in, it names the account and its balance; signed out, one row starts the login.
 */
export function ProviderAccountSection({
  account,
  onStatusChange,
  providerId,
  providerName,
}: {
  account: ProviderConfigurationAccount;
  onStatusChange?: (status: ProviderAccountStatus) => void;
  providerId: string;
  providerName: string;
}) {
  const { t, i18n } = useTranslation();
  const interactive = account.capabilities.flow === 'interactive';
  const state = useProviderAccount(providerId, onStatusChange, account.onBusyChange, interactive);
  const status = state.status.data;
  const busyIndicator = state.busy ? (
    <Spinner accessibilityLabel={t('settings.provider.loading')} size="sm" />
  ) : undefined;

  return (
    <Section
      footer={state.error ? t(`settings.provider.account.errors.${state.error}`) : undefined}
      title={t('settings.provider.config.account')}
    >
      {state.status.isPending ? (
        <Section.Item
          label={t('settings.provider.account.title', { name: providerName })}
          trailing={<Spinner accessibilityLabel={t('settings.provider.loading')} size="sm" />}
        />
      ) : status?.signedIn ? (
        <>
          <Section.Item
            label={status.displayName ?? status.email ?? providerName}
            trailing={
              account.capabilities.balance ? (
                <Inline gap="tight">
                  <Typography.Body format="numeric" tone="muted">
                    {status.balance === null
                      ? '—'
                      : new Intl.NumberFormat(i18n.language, {
                          currency: status.balance.currency,
                          style: 'currency',
                        }).format(status.balance.amount)}
                  </Typography.Body>
                  <Button
                    accessibilityLabel={t('settings.provider.account.refresh')}
                    disabled={state.busy || state.refreshing}
                    icon={<RefreshCwIcon />}
                    loading={state.refreshing}
                    onPress={() => void state.refresh()}
                    size="sm"
                    variant="ghost"
                  />
                </Inline>
              ) : undefined
            }
          />
          <Section.Item
            disabled={state.busy}
            label={t('settings.provider.account.logout')}
            onPress={() => void state.logout()}
            showChevron={false}
            trailing={busyIndicator}
          />
          {interactive ? (
            <Section.Item
              disabled={state.busy}
              label={t('settings.provider.account.login', { name: providerName })}
              onPress={() => void state.login()}
            />
          ) : null}
        </>
      ) : (
        <Section.Item
          description={t(
            account.capabilities.apiKeys
              ? 'settings.provider.config.accountKeysHint'
              : 'settings.provider.account.signInHint',
          )}
          disabled={state.busy}
          label={t('settings.provider.account.login', { name: providerName })}
          onPress={() => void state.login()}
          testID="provider-account-login"
          trailing={busyIndicator}
        />
      )}
      {!state.status.isPending && account.capabilities.enterpriseDomain ? (
        <Section.Item
          description={t('settings.provider.account.enterpriseLoginHint')}
          disabled={state.busy}
          label={t('settings.provider.account.enterpriseLogin')}
          onPress={() => void state.login('enterprise')}
          testID="provider-account-enterprise-login"
        />
      ) : null}
      {state.loginEvent?.type === 'device-code' ? (
        <Section.Item
          label={t('settings.provider.account.deviceCode')}
          description={t('settings.provider.account.deviceCodeHint')}
          trailing={
            <Inline gap="tight">
              <Typography.Body selectable emphasis="strong">
                {state.loginEvent.code}
              </Typography.Body>
              <Button
                accessibilityLabel={t('common.copy')}
                icon={<CopyIcon />}
                onPress={() => void state.copyLoginCode()}
                size="sm"
                variant="ghost"
              />
            </Inline>
          }
        />
      ) : null}
      {state.loginEvent?.type === 'device-code' || state.loginEvent?.type === 'browser' ? (
        <Section.Item
          label={t('settings.provider.account.openBrowser')}
          onPress={() => void state.openLoginBrowser()}
        />
      ) : null}
      {state.loginPrompt ? (
        <ProviderSignInPromptRow
          key={state.loginPrompt.type}
          prompt={state.loginPrompt}
          onAnswer={state.answerPrompt}
        />
      ) : null}
      {state.loginEvent && interactive ? (
        <Section.Item label={t('common.cancel')} onPress={state.cancelLogin} showChevron={false} />
      ) : null}
    </Section>
  );
}
