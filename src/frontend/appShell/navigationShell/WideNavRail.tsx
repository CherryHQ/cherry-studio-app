import SettingsIcon from '@cherrystudio/app-icons/icons/settings';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { NavigationDock } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { useAccount } from '@/frontend/appShell/account';
import {
  AccountAvatarMenu,
  canShowCloudUpgradeEntries,
  openSubscriptionSheet,
  selectCloudSubscriptionSummary,
} from '@/frontend/appShell/cloud';
import { NotificationButton } from '@/frontend/appShell/notifications';
import { useCloud } from '@/frontend/hooks/useCloud';

import { createDockItem } from './dockItem';
import { WIDE_RAIL_DESTINATIONS } from './dockTabs';
import { useNavigationShell } from './state';

/** Permanent 60pt left icon rail on wide desktop/tablet windows. */
export function WideNavRail() {
  const { t } = useTranslation();
  const { activeDestination, isOnboardingBlocking, navigateToDestination, shellMode } =
    useNavigationShell();

  if (isOnboardingBlocking || shellMode !== 'wide-rail') return null;

  return (
    <NavigationDock.Wide
      value={activeDestination}
      onValueChange={navigateToDestination}
      items={WIDE_RAIL_DESTINATIONS.map((id) => createDockItem(id, t))}
    >
      <WideRailSubscriptionButton />
      <NotificationButton rail />
      <NavigationDock.Action
        accessibilityLabel={t('navigation.settings')}
        icon={SettingsIcon}
        selected={activeDestination === 'settings'}
        onPress={() => navigateToDestination('settings')}
        testID="wide-rail-settings"
      />
      <AccountAvatarMenu preferredAlign="start" source="sidebar" testID="wide-rail-account-menu" />
    </NavigationDock.Wide>
  );
}

function WideRailSubscriptionButton() {
  const { t } = useTranslation();
  const { state: account } = useAccount();
  const { state: cloud } = useCloud();
  const { isSubscribed } = selectCloudSubscriptionSummary(cloud, {
    includeModels: false,
    isEnterprise: account.isEnterprise,
  });
  const canShowUpgrade = canShowCloudUpgradeEntries({
    platform: Platform.OS,
    distributionChannel: cloud.distributionChannel,
    billingState: cloud.billing,
  });
  if (account.isEnterprise || isSubscribed || !canShowUpgrade) return null;

  return (
    <NavigationDock.Action
      accessibilityLabel={t('cloud.subscription')}
      icon={SparklesIcon}
      onPress={() => openSubscriptionSheet({ source: 'sidebar' })}
      testID="wide-rail-subscription"
    />
  );
}
