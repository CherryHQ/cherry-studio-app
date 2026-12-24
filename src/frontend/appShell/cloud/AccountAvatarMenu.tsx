import Building2Icon from '@cherrystudio/app-icons/icons/building-2';
import CircleUserRoundIcon from '@cherrystudio/app-icons/icons/circle-user-round';
import LogOutIcon from '@cherrystudio/app-icons/icons/log-out';
import MessageSquareTextIcon from '@cherrystudio/app-icons/icons/message-square-text';
import ServerIcon from '@cherrystudio/app-icons/icons/server';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import {
  PopoverMenu,
  type PopoverMenuItem,
  Typography,
  Glyph,
  AvatarTrigger,
  Badge,
  Drawer,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack, avatarMetrics } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { useAccountActions } from '@/frontend/appShell/account';
import { getCurrentAccountRoute } from '@/frontend/appShell/account/accountNavigation';
import { ProfileAvatarImage } from '@/frontend/components/Avatar';
import { usePreference } from '@/frontend/data/hooks';
import { useCloud, useCloudForegroundRefresh } from '@/frontend/hooks/useCloud';
import { observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import { type CloudState, getActiveCloudEntitlements } from '@/shared/contracts/cloud';

import { canShowCloudUpgradeEntries } from './billingChannel';
import { CloudAvatarRing } from './CloudAvatarRing';
import { formatQuotaPercent, formatQuotaWindow } from './cloudQuotaFormatting';
import { selectCloudSubscriptionSummary } from './cloudSubscriptionSummary';
import { openSubscriptionSheet, type SubscriptionSheetSource } from './subscriptionSheetStore';

export type AccountAvatarMenuProps = {
  /** Enables the rainbow-to-quota ring cycle while the trigger is visible on screen. */
  active?: boolean;
  disabled?: boolean;
  onBeforeNavigate?: () => void;
  onOpenSettingsSubpage?: (
    target: '/settings/profile' | '/settings/usage' | '/settings/about/feedback/new',
  ) => void;
  preferredAlign?: 'start' | 'end';
  returnTo?: string;
  source?: Extract<SubscriptionSheetSource, 'settings' | 'sidebar'>;
  subscribeTestID?: string;
  testID?: string;
  usageTestID?: string;
  /** Inside AvatarTrigger.Capsule the avatar and subscription are independent targets. */
  triggerVariant?: 'avatar' | 'dock';
};

/**
 * Shared avatar trigger + Liquid Glass account popover menu used across the sidebar footer and
 * wide navigation rail. Keeps subscription/quota merged into one row and respects Enterprise and
 * distribution-channel gating.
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
  subscribeTestID = `${testID}-subscribe`,
  usageTestID = `${testID}-usage`,
  triggerVariant = 'avatar',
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
  const avatarImage = (
    <ProfileAvatarImage accessibilityLabel={displayName} size={avatarMetrics.menu.image} />
  );

  const isSubscribed = isSignedIn && summary.isSubscribed;
  const hasActiveAccount =
    cloudState.phase === 'ready' && cloudState.account?.account.status === 'active';
  const canSubscribe = summary.isEligible && canShowUpgrade && (!isSignedIn || hasActiveAccount);
  const showSubscription = isSubscribed || canSubscribe;
  const subscriptionLabel = isSubscribed
    ? summary.activePlan?.display_name?.trim() || t('cloud.subscribed')
    : t('cloud.subscription');
  const primaryQuota = isSubscribed ? summary.primaryQuotaWindow : undefined;
  const remaining = primaryQuota
    ? formatQuotaPercent(primaryQuota.ratio, i18n.language)
    : undefined;
  const remainingLabel = remaining
    ? t('cloud.remainingPercentShort', { percent: remaining })
    : undefined;
  const subscriptionA11yLabel =
    primaryQuota && remaining
      ? `${subscriptionLabel} · ${formatQuotaWindow(primaryQuota.window, i18n.language, t)} ${t('cloud.remainingPercent', { percent: remaining })}`
      : subscriptionLabel;

  const navigateToSettingsSubpage = (
    target: '/settings/profile' | '/settings/usage' | '/settings/about/feedback/new',
  ) => {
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

  const openSubscription = () => {
    if (isSubscribed) {
      navigateToSettingsSubpage('/settings/usage');
    } else {
      openSubscriptionSheet({ source });
    }
  };

  const dockAction =
    triggerVariant === 'dock' && showSubscription ? (
      <AvatarTrigger.CapsuleButton
        accessibilityLabel={subscriptionA11yLabel}
        disabled={disabled}
        onPress={openSubscription}
        testID={isSubscribed ? usageTestID : subscribeTestID}
        variant="label"
      >
        {!isSubscribed ? <Glyph icon={SparklesIcon} size="caption" fixed /> : null}
        <Drawer.Caption role="dock">{remainingLabel ?? subscriptionLabel}</Drawer.Caption>
      </AvatarTrigger.CapsuleButton>
    ) : null;

  if (!isSignedIn) {
    const SignInButton =
      triggerVariant === 'dock' ? AvatarTrigger.CapsuleButton : AvatarTrigger.Action;
    return (
      <>
        <SignInButton
          accessibilityLabel={t('account.login.signIn')}
          disabled={disabled || account.isBusy}
          onPress={() => openSignIn()}
          testID={testID}
        >
          {avatarImage}
        </SignInButton>
        {dockAction}
      </>
    );
  }

  const DetailIcon =
    organization?.kind === 'organization'
      ? Building2Icon
      : organization?.kind === 'server'
        ? ServerIcon
        : null;
  const subtitle = organization
    ? organization.label
    : account.name || account.maskedIdentifier || t('account.signedIn');

  const items: PopoverMenuItem[] = [];

  if (showSubscription) {
    items.push({
      accessibilityValue: { text: isSubscribed ? subscriptionA11yLabel : t('cloud.upgrade') },
      icon: <Glyph icon={SparklesIcon} tone="popover" />,
      id: 'subscription',
      label: subscriptionLabel,
      onPress: openSubscription,
      testID: 'account-menu-subscription',
      trailing: isSubscribed ? (
        remainingLabel ? (
          <Typography.Caption format="numeric" numberOfLines={1}>
            {remainingLabel}
          </Typography.Caption>
        ) : undefined
      ) : (
        <Badge.Action>{t('cloud.upgrade')}</Badge.Action>
      ),
    });
  }

  items.push({
    icon: <Glyph icon={MessageSquareTextIcon} tone="popover" />,
    id: 'feedback',
    label: t('settings.about.feedback.title'),
    onPress: () => navigateToSettingsSubpage('/settings/about/feedback/new'),
    testID: 'account-menu-feedback',
  });

  if (canSwitchOrganization) {
    items.push({
      disabled: account.isBusy,
      icon: <Glyph icon={Building2Icon} tone="popover" />,
      id: 'switch-organization',
      label: t('account.switchOrganization'),
      onPress: () => switchOrganization(),
      testID: 'account-menu-switch-organization',
    });
  }

  items.push({
    disabled: account.isBusy,
    icon: <Glyph icon={CircleUserRoundIcon} tone="popover" />,
    id: 'switch-account',
    label: t('account.switch'),
    onPress: () => openSignIn(),
    testID: 'account-menu-switch-account',
  });

  items.push({
    destructive: true,
    disabled: account.isBusy,
    icon: <Glyph icon={LogOutIcon} tone="destructive" />,
    id: 'sign-out',
    label: t('account.signOut'),
    onPress: requestSignOut,
    testID: 'account-menu-sign-out',
  });

  const header = (
    <Inline gap="control">
      {isSubscribed ? (
        <CloudAvatarRing active={false} ratio={undefined} size={avatarMetrics.menu.ring}>
          {avatarImage}
        </CloudAvatarRing>
      ) : (
        avatarImage
      )}
      <ContentStack size="remaining">
        <Typography.Compact emphasis="strong" tone="popover" numberOfLines={1}>
          {displayName}
        </Typography.Compact>
        <Inline gap="tight">
          {DetailIcon ? <Glyph icon={DetailIcon} size="indicator" tone="muted" fixed /> : null}
          <Typography.Caption fit="shrink" numberOfLines={1}>
            {subtitle}
          </Typography.Caption>
        </Inline>
      </ContentStack>
    </Inline>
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

  // The dock's ring and the percentage beside it must describe the same quota window.
  const ringRatios =
    triggerVariant === 'dock' && primaryQuota
      ? [primaryQuota.ratio]
      : quotas.map((quota) => quota.ratio);

  return (
    <>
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
        preferredWidth="identity"
        testID={testID}
      >
        <AvatarTrigger
          active={active && !disabled}
          ring={isSubscribed ? CloudAvatarRing : undefined}
          ratios={ringRatios}
          variant={triggerVariant}
        >
          {avatarImage}
        </AvatarTrigger>
      </PopoverMenu>
      {dockAction}
    </>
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
  const subscription = observeAppLifecycle({ onActive: checkExpiry });
  return () => {
    subscription.remove();
    clearTimeout(timer);
  };
}
