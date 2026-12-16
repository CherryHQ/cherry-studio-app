import Building2Icon from '@cherrystudio/app-icons/icons/building-2';
import CircleUserRoundIcon from '@cherrystudio/app-icons/icons/circle-user-round';
import LogInIcon from '@cherrystudio/app-icons/icons/log-in';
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
} from '@cherrystudio/ui/components';
import { Inline, ContentStack, avatarMetrics } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Platform } from 'react-native';

import { useAccountActions } from '@/frontend/appShell/account';
import { getCurrentAccountRoute } from '@/frontend/appShell/account/accountNavigation';
import { ProfileAvatarImage } from '@/frontend/components/Avatar';
import { usePreference } from '@/frontend/data/hooks';
import { useCloud, useCloudForegroundRefresh } from '@/frontend/hooks/useCloud';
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
  /** `dock` fuses the signed-out avatar and subscription trigger into one pill capsule. */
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
  subscribeTestID,
  testID = 'account-avatar-menu',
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

  if (!isSignedIn && triggerVariant === 'avatar') {
    const signInDisabled = disabled || account.isBusy;
    return (
      <AvatarTrigger.Action
        accessibilityLabel={t('account.login.signIn')}
        disabled={signInDisabled}
        onPress={() => openSignIn()}
        testID={testID}
      >
        {avatarImage}
      </AvatarTrigger.Action>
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
    : isSignedIn
      ? account.name || account.maskedIdentifier || t('account.signedIn')
      : t('account.notSignedIn');

  const isSubscribed = isSignedIn && !account.isEnterprise && summary.isSubscribed;
  const showCloudRow =
    isSignedIn &&
    !account.isEnterprise &&
    (isSubscribed ||
      (account.isSignedIn &&
        cloudState.phase === 'ready' &&
        cloudState.account?.account.status === 'active' &&
        canShowUpgrade));

  const planLabel = summary.activePlan?.display_name?.trim() || t('cloud.subscribed');
  const primaryQuota = summary.primaryQuotaWindow;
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
    primaryQuota ? (
      <Typography.Caption format="numeric" numberOfLines={1}>
        {t('cloud.remainingPercentShort', {
          percent: formatQuotaPercent(primaryQuota.ratio, i18n.language),
        })}
      </Typography.Caption>
    ) : undefined
  ) : (
    <Badge.Action>{t('cloud.upgrade')}</Badge.Action>
  );

  const items: PopoverMenuItem[] = [];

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

  if (showCloudRow) {
    items.push({
      accessibilityValue: { text: subscriptionA11yLabel },
      icon: <Glyph icon={SparklesIcon} tone="popover" />,
      id: 'subscription',
      label: isSubscribed ? planLabel : t('cloud.subscription'),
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

  items.push({
    icon: <Glyph icon={MessageSquareTextIcon} tone="popover" />,
    id: 'feedback',
    label: t('settings.about.feedback.title'),
    onPress: () => navigateToSettingsSubpage('/settings/about/feedback/new'),
    testID: 'account-menu-feedback',
  });

  if (!isSignedIn) {
    items.push({
      disabled: account.isBusy,
      icon: <Glyph icon={LogInIcon} tone="popover" />,
      id: 'sign-in',
      label: t('account.login.signIn'),
      onPress: () => openSignIn(),
      testID: 'account-menu-sign-in',
    });
  } else {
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
  }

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

  const showSignedOutSubscription =
    triggerVariant === 'dock' && !isSignedIn && !account.isEnterprise && canShowUpgrade;

  const popoverMenuProps = {
    accessibilityLabel: t('settings.profile.title'),
    accessibilityValue: { text: accessibilityValue },
    disabled,
    header,
    headerAccessibilityLabel: t('settings.profile.edit'),
    headerTestID: 'account-menu-profile',
    items,
    menuTestID: `${testID}-popover`,
    onHeaderPress: () => navigateToSettingsSubpage('/settings/profile'),
    preferredAlign,
    preferredPlacement: 'above' as const,
    preferredWidth: 'identity' as const,
    testID,
  };

  if (showSignedOutSubscription) {
    return (
      <AvatarTrigger.Capsule
        action={
          <>
            <Glyph icon={SparklesIcon} size="caption" fixed />
            <Typography.Compact emphasis="medium" fit="shrink" numberOfLines={1}>
              {t('cloud.subscription')}
            </Typography.Compact>
          </>
        }
        actionAccessibilityLabel={t('cloud.subscription')}
        actionDisabled={disabled}
        actionTestID={subscribeTestID ?? `${testID}-subscribe`}
        onActionPress={() => openSubscriptionSheet({ source })}
      >
        <PopoverMenu {...popoverMenuProps}>
          <AvatarTrigger.CapsuleLeading>{avatarImage}</AvatarTrigger.CapsuleLeading>
        </PopoverMenu>
      </AvatarTrigger.Capsule>
    );
  }

  return (
    <PopoverMenu {...popoverMenuProps}>
      <AvatarTrigger
        active={active && !disabled}
        ring={isSubscribed ? CloudAvatarRing : undefined}
        ratios={quotas.map((quota) => quota.ratio)}
      >
        {avatarImage}
      </AvatarTrigger>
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
