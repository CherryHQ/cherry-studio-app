import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { Surface } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { Platform, Text, View } from 'react-native';
import { Pressable } from 'react-native-gesture-handler';

import { useAccount } from '@/frontend/appShell/account';
import {
  canShowCloudUpgradeEntries,
  openSubscriptionSheet,
  selectCloudSubscriptionSummary,
} from '@/frontend/appShell/cloud';
import { useCloud } from '@/frontend/hooks/useCloud';
import { appSidebar } from '@/frontend/utils/constants';

import { useSidebarActions } from '../context';

export function SidebarSubscriptionButton({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const { openSettingsSubpage } = useSidebarActions('SidebarSubscriptionButton');
  const { state: account } = useAccount();
  const { state: cloud } = useCloud();
  const { activePlan, isSubscribed } = selectCloudSubscriptionSummary(cloud, {
    includeModels: false,
    isEnterprise: account.isEnterprise,
  });
  const canShowUpgrade = canShowCloudUpgradeEntries({
    platform: Platform.OS,
    distributionChannel: cloud.distributionChannel,
    billingState: cloud.billing,
  });
  if (account.isEnterprise || (!isSubscribed && !canShowUpgrade)) return null;

  const label = isSubscribed
    ? activePlan?.display_name?.trim() || t('cloud.subscription')
    : t('cloud.subscription');

  return (
    <View className="shrink">
      <Surface interactive shape="pill">
        <Pressable
          accessibilityLabel={label}
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => {
            if (account.isSignedIn && isSubscribed) openSettingsSubpage('/settings/usage');
            else openSubscriptionSheet({ source: 'sidebar' });
          }}
          style={({ pressed }) => ({
            alignItems: 'center',
            flexDirection: 'row',
            gap: 6,
            height: appSidebar.dockHeight,
            justifyContent: 'center',
            opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
            paddingHorizontal: 14,
          })}
          testID="sidebar-subscription"
        >
          <SparklesIcon className="size-4 shrink-0 text-sidebar-foreground" />
          <Text className="shrink font-medium text-sm text-sidebar-foreground" numberOfLines={1}>
            {label}
          </Text>
        </Pressable>
      </Surface>
    </View>
  );
}
