import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { Surface } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { Platform, Text } from 'react-native';

import { useAccount } from '@/frontend/appShell/account';
import {
  canShowCloudUpgradeEntries,
  openSubscriptionSheet,
  selectCloudSubscriptionSummary,
} from '@/frontend/appShell/cloud';
import { useCloud } from '@/frontend/hooks/useCloud';
import { appSidebar } from '@/frontend/utils/constants';

import { SidebarPressable } from './SidebarPressable';

export function SidebarSubscriptionButton({ disabled }: { disabled: boolean }) {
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

  const label = t('cloud.subscription');

  return (
    <ContentStack size="shrink">
      <Surface interactive shape="pill">
        <SidebarPressable
          accessibilityLabel={label}
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => openSubscriptionSheet({ source: 'sidebar' })}
          className="flex-row items-center justify-center gap-1.5 px-3.5"
          style={{ height: appSidebar.dockHeight }}
          testID="sidebar-subscription"
        >
          <SparklesIcon className="size-4 shrink-0 text-sidebar-foreground" />
          <Text className="shrink font-medium text-sm text-sidebar-foreground" numberOfLines={1}>
            {label}
          </Text>
        </SidebarPressable>
      </Surface>
    </ContentStack>
  );
}
