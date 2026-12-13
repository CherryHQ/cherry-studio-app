import { Sortable, Spinner, Switch } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { type AccessibilityProps, type ViewProps } from 'react-native';

import { ProviderAvatar } from '@/frontend/components/Avatar';
import { withPolicy } from '@/frontend/components/Policy';
import { useBackendModule } from '@/frontend/data';
import type { Provider } from '@/shared/data/types/provider';

import { SettingsServiceRow } from '../../components/SettingsServiceRow';
import { ProviderAccountBadge } from './ProviderAccountBadge';

const ProviderListRowView = memo(function ProviderListRow({
  accessibilityActions,
  canSignIn = true,
  isEnabled,
  isPending,
  onAccessibilityAction,
  onOpen,
  onToggle,
  provider,
}: {
  accessibilityActions?: AccessibilityProps['accessibilityActions'];
  /** Offers the provider's account sign-in where it has one. */
  canSignIn?: boolean;
  isEnabled: boolean;
  isPending: boolean;
  onAccessibilityAction?: ViewProps['onAccessibilityAction'];
  onOpen: (provider: Provider) => void;
  onToggle: (provider: Provider, isEnabled: boolean) => void;
  provider: Provider;
}) {
  const { t } = useTranslation();
  const accounts = useBackendModule('providers').accounts;
  const supportsSignIn = canSignIn && accounts.getCapabilities(provider).signIn;
  const statusLabel = t(
    isEnabled ? 'settings.provider.status.enabled' : 'settings.provider.status.disabled',
  );

  return (
    <SettingsServiceRow
      accessibilityActions={accessibilityActions}
      accessibilityLabel={[
        provider.name,
        statusLabel,
        supportsSignIn ? t('settings.provider.account.signInSupported') : undefined,
      ]
        .filter(Boolean)
        .join(', ')}
      accessibilityState={{ busy: isPending }}
      // Detail remains readable inside a locked group.
      locked={false}
      id={provider.id}
      name={provider.name}
      nameAccessory={supportsSignIn ? <ProviderAccountBadge /> : undefined}
      avatar={
        <ProviderAvatar
          logoKey={provider.logoKey}
          presetProviderId={provider.presetProviderId}
          providerId={provider.id}
          providerName={provider.name}
        />
      }
      onAccessibilityAction={onAccessibilityAction}
      onPress={() => {
        if (!isPending) onOpen(provider);
      }}
      showChevron={false}
      testID={`provider-row-${provider.id}`}
      trailingAction={
        <Inline gap="compact">
          {isPending ? (
            <Spinner accessibilityLabel={t('settings.provider.status.updating')} size="sm" />
          ) : null}
          <Sortable.Exclusion>
            <Switch
              accessibilityLabel={t(
                isEnabled
                  ? 'settings.provider.disableProviderNamed'
                  : 'settings.provider.enableProviderNamed',
                { name: provider.name },
              )}
              disabled={isPending}
              onValueChange={(value) => onToggle(provider, value)}
              recyclingKey={provider.id}
              testID={`provider-enabled-switch-${provider.id}`}
              value={isEnabled}
            />
          </Sortable.Exclusion>
        </Inline>
      }
    />
  );
});

/** Organization providers have no account to sign in to; their switch renders locked. */
export const ProviderListRow = withPolicy(ProviderListRowView, (policy) =>
  policy.canEdit('provider') ? {} : { canSignIn: false },
);
