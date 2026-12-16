import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { Drawer, Surface } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { useAccount } from '@/frontend/appShell/account';
import {
  canShowCloudUpgradeEntries,
  openSubscriptionSheet,
  selectCloudSubscriptionSummary,
} from '@/frontend/appShell/cloud';
import { useCloud } from '@/frontend/hooks/useCloud';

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
        <Drawer.Button
          accessibilityLabel={label}
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => openSubscriptionSheet({ source: 'sidebar' })}
          variant="offer"
          testID="sidebar-subscription"
        >
          <Drawer.Glyph icon={SparklesIcon} tone="compact" />
          <Drawer.Caption role="offer">{label}</Drawer.Caption>
        </Drawer.Button>
      </Surface>
    </ContentStack>
  );
}
