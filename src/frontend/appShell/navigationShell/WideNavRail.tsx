import SettingsIcon from '@cherrystudio/app-icons/icons/settings';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { haptics } from '@cherrystudio/ui/haptics';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAccount } from '@/frontend/appShell/account';
import {
  AccountAvatarMenu,
  canShowCloudUpgradeEntries,
  openSubscriptionSheet,
  selectCloudSubscriptionSummary,
} from '@/frontend/appShell/cloud';
import { useCloud } from '@/frontend/hooks/useCloud';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

import { getNavTitleKey, WIDE_RAIL_DESTINATIONS } from './dockTabs';
import { NavIcon } from './NavIcon';
import { WIDE_RAIL_WIDTH } from './shellMode';
import { useNavigationShell } from './state';

/** Permanent 60pt left icon rail on wide desktop/tablet windows. */
export function WideNavRail() {
  const { t } = useTranslation();
  const outerInsets = useSafeAreaInsets();
  const { activeDestination, isOnboardingBlocking, navigateToDestination, shellMode } =
    useNavigationShell();
  const [foregroundColor, mutedForegroundColor] = useThemeColor(['foreground', 'muted-foreground']);

  if (isOnboardingBlocking || shellMode !== 'wide-rail') {
    return null;
  }

  const isSettingsActive = activeDestination === 'settings';

  return (
    <View
      accessibilityRole="tablist"
      className="bg-background border-sidebar-border h-full shrink-0 items-center justify-between border-r"
      style={{
        paddingBottom: Math.max(outerInsets.bottom, 14),
        paddingLeft: outerInsets.left,
        paddingTop: outerInsets.top + 10,
        width: outerInsets.left + WIDE_RAIL_WIDTH,
      }}
      testID="wide-nav-rail"
    >
      <ScrollView
        alwaysBounceVertical={false}
        className="w-full flex-1"
        contentContainerClassName="items-center gap-1.5 pb-2"
        showsVerticalScrollIndicator={false}
      >
        {WIDE_RAIL_DESTINATIONS.map((dest) => {
          const isActive = activeDestination === dest;
          return (
            <Pressable
              key={dest}
              accessibilityLabel={t(getNavTitleKey(dest))}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              className={`h-10 w-10 items-center justify-center rounded-xl active:scale-[0.97] active:bg-secondary ${
                isActive ? 'bg-secondary-active' : ''
              }`}
              onPress={() => {
                if (!isActive) {
                  haptics.selection();
                }
                navigateToDestination(dest);
              }}
              testID={`wide-rail-tab-${dest}`}
            >
              <NavIcon
                color={isActive ? foregroundColor : mutedForegroundColor}
                filled={isActive}
                id={dest}
                size={22}
              />
            </Pressable>
          );
        })}
      </ScrollView>

      <View className="shrink-0 items-center gap-2.5 pt-2">
        <WideRailSubscriptionButton />
        <Pressable
          accessibilityLabel={t('navigation.settings')}
          accessibilityRole="button"
          accessibilityState={{ selected: isSettingsActive }}
          className={`h-10 w-10 items-center justify-center rounded-full active:scale-[0.97] active:opacity-80 ${
            isSettingsActive ? 'bg-secondary-active border-border-selected border' : ''
          }`}
          onPress={() => {
            if (!isSettingsActive) {
              haptics.selection();
            }
            navigateToDestination('settings');
          }}
          testID="wide-rail-settings"
        >
          <SettingsIcon
            color={isSettingsActive ? foregroundColor : mutedForegroundColor}
            size={20}
          />
        </Pressable>

        <AccountAvatarMenu
          preferredAlign="start"
          source="sidebar"
          testID="wide-rail-account-menu"
        />
      </View>
    </View>
  );
}

function WideRailSubscriptionButton() {
  const { t } = useTranslation();
  const router = useRouter();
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

  return (
    <Pressable
      accessibilityLabel={
        isSubscribed
          ? activePlan?.display_name?.trim() || t('cloud.subscribed')
          : t('cloud.subscription')
      }
      accessibilityRole="button"
      className="size-10 items-center justify-center rounded-full active:scale-[0.97] active:opacity-80"
      onPress={() => {
        if (account.isSignedIn && isSubscribed) router.push('/settings/usage');
        else openSubscriptionSheet({ source: 'sidebar' });
      }}
      testID="wide-rail-subscription"
    >
      <SparklesIcon className="size-5 text-muted-foreground" />
    </Pressable>
  );
}
