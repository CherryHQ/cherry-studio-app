import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import { Button, Section, Spinner, Typography } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import { useProviderAccount } from '@/frontend/appShell/account';
import { useI18n } from '@/frontend/i18n';
import type { ProviderConfigurationAccount } from '@/frontend/types/providerConfiguration';

import { ProviderSignInPromptRow } from '../ProviderSignInPromptRow';

/**
 * Signing in to the provider's account, shown as rows like the rest of the page. Signed
 * in, it names the account and its balance; signed out, one row starts the login.
 */
export function ProviderAccountSection({
  account,
  children,
  importPreset,
  browserPolicy,
  onSignedIn,
  providerId,
  providerName,
}: {
  account: ProviderConfigurationAccount;
  children?: (
    section: ReactNode,
    signIn?: { onPress(): void; busy: boolean; error?: string },
  ) => ReactNode;
  browserPolicy?: 'automatic';
  importPreset?: (signal: AbortSignal) => Promise<{ id: string } | null>;
  onSignedIn?: () => void;
  providerId: string;
  providerName: string;
}) {
  const { t, format } = useI18n();
  const interactive = account.capabilities.flow === 'interactive';
  const state = useProviderAccount({
    providerId,
    onSignedIn,
    onBusyChange: account.onBusyChange,
    interactive,
    browserPolicy,
    importPreset,
  });
  const status = importPreset ? undefined : state.status.data;
  const pending = !importPreset && state.status.isPending;
  const busyIndicator = state.busy ? (
    <Spinner accessibilityLabel={t('settings.provider.loading')} size="sm" />
  ) : undefined;

  const login = () => void state.login();
  const error = state.error ? t(`settings.provider.account.errors.${state.error}`) : undefined;
  const section = (
    <Section footer={error} title={t('settings.provider.config.account')}>
      {pending ? (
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
                      : format.number(status.balance.amount, {
                          currency: status.balance.currency,
                          style: 'currency',
                        })}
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
              onPress={login}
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
          onPress={login}
          testID="provider-account-login"
          trailing={busyIndicator}
        />
      )}
      {!pending && account.capabilities.enterpriseDomain ? (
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
  if (!children) return section;
  // A single login can occupy the host's primary action. Keep multi-step prompts in the section.
  const canStart =
    !pending &&
    !status?.signedIn &&
    !state.loginPrompt &&
    !state.loginEvent &&
    !account.capabilities.enterpriseDomain;
  return children(section, canStart ? { onPress: login, busy: state.busy, error } : undefined);
}
