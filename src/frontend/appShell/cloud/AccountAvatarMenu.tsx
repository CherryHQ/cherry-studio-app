import Building2Icon from '@cherrystudio/app-icons/icons/building-2';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import CircleUserRoundIcon from '@cherrystudio/app-icons/icons/circle-user-round';
import LogInIcon from '@cherrystudio/app-icons/icons/log-in';
import LogOutIcon from '@cherrystudio/app-icons/icons/log-out';
import ServerIcon from '@cherrystudio/app-icons/icons/server';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { Image, PopoverMenu, type PopoverMenuItem, Surface } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { type PropsWithChildren, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AccessibilityInfo, AppState, Platform, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { useAccountActions } from '@/frontend/appShell/account';
import { getCurrentAccountRoute } from '@/frontend/appShell/account/accountNavigation';
import { getAppLogo } from '@/frontend/appShell/branding';
import { ProfileAvatarImage } from '@/frontend/components/Avatar';
import { usePreference } from '@/frontend/data/hooks';
import { useCloud, useCloudForegroundRefresh } from '@/frontend/hooks/useCloud';
import { type CloudState, getActiveCloudEntitlements } from '@/shared/contracts/cloud';

import { canShowCloudUpgradeEntries } from './billingChannel';
import { CloudAvatarRing } from './CloudAvatarRing';
import { formatQuotaPercent, formatQuotaWindow } from './cloudQuotaFormatting';
import {
  type CloudQuotaWindowEntry,
  selectCloudSubscriptionSummary,
} from './cloudSubscriptionSummary';
import { openSubscriptionSheet, type SubscriptionSheetSource } from './subscriptionSheetStore';

export type AccountAvatarMenuProps = {
  /** Enables the rainbow-to-quota ring cycle while the trigger is visible on screen. */
  active?: boolean;
  disabled?: boolean;
  onBeforeNavigate?: () => void;
  onOpenSettingsSubpage?: (target: '/settings/profile' | '/settings/usage') => void;
  preferredAlign?: 'start' | 'end';
  returnTo?: string;
  source?: Extract<SubscriptionSheetSource, 'settings' | 'sidebar'>;
  testID?: string;
};

/**
 * Shared pure-avatar trigger + Liquid Glass account popover menu used across the sidebar footer
 * and wide navigation rail. Keeps subscription/quota merged into one row and respects Enterprise
 * and distribution-channel gating.
 */
export function AccountAvatarMenu({
  active = true,
  disabled = false,
  onBeforeNavigate,
  onOpenSettingsSubpage,
  preferredAlign = 'start',
  returnTo,
  source = 'sidebar',
  testID = 'account-avatar-menu',
}: AccountAvatarMenuProps) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const [userName] = usePreference('app.user.name');
  const {
    canSwitchOrganization,
    isSignedIn,
    openSignIn,
    organization,
    requestSignOut,
    state: account,
    switchOrganization,
  } = useAccountActions({ onBeforeNavigate, returnTo });
  const { state: cloudState } = useCloud();
  useCloudForegroundRefresh(active && !account.isEnterprise);
  const [expiryCheck, setExpiryCheck] = useState<{ snapshot: CloudState; at: number }>();
  const checkedAt = expiryCheck?.snapshot === cloudState ? expiryCheck.at : undefined;

  let nextExpiryAt: number | undefined;
  if (!account.isEnterprise) {
    for (const { expires_at } of getActiveCloudEntitlements(cloudState, checkedAt)) {
      const expiresAt = Date.parse(expires_at ?? '');
      if (Number.isFinite(expiresAt)) {
        nextExpiryAt = Math.min(nextExpiryAt ?? expiresAt, expiresAt);
      }
    }
  }
  const summary = selectCloudSubscriptionSummary(cloudState, {
    includeModels: false,
    isEnterprise: account.isEnterprise,
    now: checkedAt,
  });
  // A confirmed subscription can expire while the Cloud snapshot stays the same.
  useEffect(() => {
    if (nextExpiryAt === undefined) return;
    return scheduleSubscriptionExpiry(nextExpiryAt, (at) =>
      setExpiryCheck({ snapshot: cloudState, at }),
    );
  }, [nextExpiryAt, cloudState]);

  const canShowUpgrade = canShowCloudUpgradeEntries({
    platform: Platform.OS,
    distributionChannel: cloudState.distributionChannel,
    billingState: cloudState.billing,
  });
  const quotas = summary.activeQuotaWindows;
  const displayName = userName.trim() || t('settings.profile.title');
  const avatarImage = <ProfileAvatarImage accessibilityLabel={displayName} size={36} />;

  const DetailIcon =
    organization?.kind === 'organization'
      ? Building2Icon
      : organization?.kind === 'server'
        ? ServerIcon
        : null;
  const subtitle = organization
    ? organization.label
    : isSignedIn
      ? account.name || account.maskedIdentifier || t('account.signedIn')
      : t('account.notSignedIn');

  const isSubscribed = isSignedIn && !account.isEnterprise && summary.isSubscribed;
  const showCloudRow =
    !account.isEnterprise &&
    (isSubscribed ||
      (account.isSignedIn &&
        cloudState.phase === 'ready' &&
        cloudState.account?.account.status === 'active' &&
        canShowUpgrade));

  const planLabel = summary.activePlan?.display_name?.trim() || t('cloud.subscribed');
  const primaryQuota = summary.primaryQuotaWindow;
  const subscriptionLabel = primaryQuota
    ? `${planLabel} · ${t('cloud.remainingPercent', {
        percent: formatQuotaPercent(primaryQuota.ratio, i18n.language),
      })}`
    : planLabel;
  const subscriptionA11yLabel = !isSubscribed
    ? t('cloud.upgrade')
    : primaryQuota
      ? `${planLabel} · ${formatQuotaWindow(primaryQuota.window, i18n.language, t)} ${t(
          'cloud.remainingPercent',
          {
            percent: formatQuotaPercent(primaryQuota.ratio, i18n.language),
          },
        )}`
      : planLabel;

  const subscriptionTrailing = isSubscribed ? (
    <Text className="text-xs text-muted-foreground tabular-nums">{subscriptionLabel}</Text>
  ) : (
    <View className="rounded-full bg-foreground px-2 py-0.5">
      <Text className="font-semibold text-xs text-background">{t('cloud.upgrade')}</Text>
    </View>
  );

  const items: PopoverMenuItem[] = [];

  const navigateToSettingsSubpage = (target: '/settings/profile' | '/settings/usage') => {
    if (onOpenSettingsSubpage) {
      onOpenSettingsSubpage(target);
      return;
    }
    const currentPath = getCurrentAccountRoute().pathname;
    if (currentPath === target) return;
    onBeforeNavigate?.();
    if (currentPath.startsWith('/settings/')) {
      router.replace(target);
    } else {
      router.push(target);
    }
  };

  if (showCloudRow) {
    items.push({
      accessibilityValue: { text: subscriptionA11yLabel },
      group: 'cloud',
      icon: <SparklesIcon className="size-4 text-popover-foreground" />,
      id: 'subscription',
      label: t('cloud.subscription'),
      onPress: () => {
        if (isSubscribed) {
          navigateToSettingsSubpage('/settings/usage');
        } else {
          openSubscriptionSheet({ source });
        }
      },
      testID: 'account-menu-subscription',
      trailing: subscriptionTrailing,
    });
  }

  if (!isSignedIn) {
    items.push({
      disabled: account.isBusy,
      group: 'account',
      icon: <LogInIcon className="size-4 text-popover-foreground" />,
      id: 'sign-in',
      label: t('account.login.signIn'),
      onPress: () => openSignIn(),
      testID: 'account-menu-sign-in',
    });
  } else {
    if (canSwitchOrganization) {
      items.push({
        disabled: account.isBusy,
        group: 'account',
        icon: <Building2Icon className="size-4 text-popover-foreground" />,
        id: 'switch-organization',
        label: t('account.switchOrganization'),
        onPress: () => switchOrganization(),
        testID: 'account-menu-switch-organization',
      });
    }

    items.push({
      disabled: account.isBusy,
      group: 'account',
      icon: <CircleUserRoundIcon className="size-4 text-popover-foreground" />,
      id: 'switch-account',
      label: t('account.switch'),
      onPress: () => openSignIn(),
      testID: 'account-menu-switch-account',
    });

    items.push({
      destructive: true,
      disabled: account.isBusy,
      group: 'account',
      icon: <LogOutIcon className="size-4 text-destructive" />,
      id: 'sign-out',
      label: t('account.signOut'),
      onPress: requestSignOut,
      testID: 'account-menu-sign-out',
    });
  }

  const header = (
    <View className="flex-row items-center gap-2.5">
      {isSubscribed ? (
        <CloudAvatarRing active={false} ratio={undefined} size={42}>
          {avatarImage}
        </CloudAvatarRing>
      ) : (
        avatarImage
      )}
      <View className="min-w-0 flex-1">
        <Text className="font-semibold text-sm text-popover-foreground" numberOfLines={1}>
          {displayName}
        </Text>
        <View className="flex-row items-center gap-1">
          {DetailIcon ? <DetailIcon className="size-3 shrink-0 text-muted-foreground" /> : null}
          <Text className="shrink text-xs text-muted-foreground" numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </View>
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
    </View>
  );

  const accessibilityValue = [
    displayName,
    summary.activePlan?.display_name,
    ...quotas.map(
      (entry) =>
        `${formatQuotaWindow(entry.window, i18n.language, t)} ${t('cloud.remainingPercent', {
          percent: formatQuotaPercent(entry.ratio, i18n.language),
        })}`,
    ),
  ]
    .filter(Boolean)
    .join('; ');

  return (
    <PopoverMenu
      accessibilityLabel={t('settings.profile.title')}
      accessibilityValue={{ text: accessibilityValue }}
      disabled={disabled}
      header={header}
      headerAccessibilityLabel={t('settings.profile.edit')}
      headerTestID="account-menu-profile"
      items={items}
      menuTestID={`${testID}-popover`}
      onHeaderPress={() => navigateToSettingsSubpage('/settings/profile')}
      preferredAlign={preferredAlign}
      preferredPlacement="above"
      preferredWidth={244}
      testID={testID}
    >
      <AccountTriggerAvatar
        active={active && !disabled}
        isEnterprise={account.isEnterprise}
        isSubscribed={isSubscribed}
        quotas={quotas}
      >
        {avatarImage}
      </AccountTriggerAvatar>
    </PopoverMenu>
  );
}

function scheduleSubscriptionExpiry(expiresAt: number, onExpiry: (at: number) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const checkExpiry = () => {
    clearTimeout(timer);
    const now = Date.now();
    if (now >= expiresAt) {
      onExpiry(now);
    } else {
      // Native timers take a signed 32-bit delay, which can be shorter than a paid period.
      timer = setTimeout(checkExpiry, Math.min(expiresAt - now, 2_147_483_647));
    }
  };
  checkExpiry();
  const subscription = AppState.addEventListener('change', (status) => {
    if (status === 'active') checkExpiry();
  });
  return () => {
    subscription.remove();
    clearTimeout(timer);
  };
}

function AccountTriggerAvatar({
  active,
  children,
  isEnterprise,
  isSubscribed,
  quotas,
}: PropsWithChildren<{
  active: boolean;
  isEnterprise: boolean;
  isSubscribed: boolean;
  quotas: readonly CloudQuotaWindowEntry[];
}>) {
  const initialReducedMotion = useReducedMotion();
  const [reducedMotion, setReducedMotion] = useState(initialReducedMotion);
  const [isForeground, setIsForeground] = useState(AppState.currentState === 'active');

  useEffect(() => {
    const foreground = AppState.addEventListener('change', (status) => {
      setIsForeground(status === 'active');
    });
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => {
      foreground.remove();
      motion.remove();
    };
  }, []);

  const ringActive = active && isForeground && !reducedMotion;
  // Frame 0 renders the rainbow subscription rim; subsequent frames step through quota windows.
  const [activeIndex, setActiveIndex] = useState(0);
  const frameCount = quotas.length + 1;
  const rotating = Boolean(isSubscribed && ringActive && quotas.length);
  if (!rotating && activeIndex !== 0) setActiveIndex(0);
  const index = activeIndex % frameCount;

  useEffect(() => {
    if (!rotating) return;
    const timer = setTimeout(
      () => setActiveIndex((current) => (current + 1) % frameCount),
      index === 0 ? 4000 : 3000,
    );
    return () => clearTimeout(timer);
  }, [frameCount, index, rotating]);

  const activeQuota = reducedMotion ? quotas[0] : quotas[index - 1];
  const enterpriseCornerBadge = isEnterprise ? (
    <View
      aria-hidden
      className="absolute right-0 bottom-0 size-4 overflow-hidden rounded-full border border-background bg-background"
      pointerEvents="none"
    >
      <Image accessibilityIgnoresInvertColors className="size-full" source={getAppLogo()} />
    </View>
  ) : null;

  return isSubscribed ? (
    <View className="relative size-11 items-center justify-center">
      <CloudAvatarRing active={ringActive} ratio={activeQuota?.ratio}>
        {children}
      </CloudAvatarRing>
    </View>
  ) : (
    <Surface interactive shape="circle">
      <View className="relative size-11 items-center justify-center">
        {children}
        {enterpriseCornerBadge}
      </View>
    </Surface>
  );
}
