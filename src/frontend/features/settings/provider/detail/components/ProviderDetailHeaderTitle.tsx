import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import { Spinner, TactilePressable } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { duration, easing, spring } from '@cherrystudio/ui/motion';
import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import { useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { ProviderAvatar } from '@/frontend/components/Avatar';

const HEADER_AVATAR_SIZE = 20;

export type ProviderDetailHeaderTitleProps = {
  isConfigOpen: boolean;
  isConfigured: boolean;
  isSyncMode: boolean;
  isSyncing: boolean;
  logoKey?: string | null;
  onToggleConfig: () => void;
  presetProviderId?: string;
  providerId: string;
  providerName: string;
};

/**
 * Interactive center header title: `[ProviderAvatar 20px] ProviderName ▾` with a quiet
 * auto-sync subtitle underneath that fades away when settled.
 */
export function ProviderDetailHeaderTitle({
  isConfigOpen,
  isConfigured,
  isSyncMode,
  isSyncing,
  logoKey,
  onToggleConfig,
  presetProviderId,
  providerId,
  providerName,
}: ProviderDetailHeaderTitleProps) {
  const { t } = useTranslation();
  const reducedMotion = useLiveReducedMotion();
  const chevronRotation = useSharedValue(isConfigOpen ? 180 : 0);
  const syncOpacity = useSharedValue(isSyncing ? 1 : 0);

  useLayoutEffect(() => {
    const targetRotation = isConfigOpen ? 180 : 0;
    chevronRotation.set(
      reducedMotion
        ? targetRotation
        : withSpring(targetRotation, { ...spring.tactile, reduceMotion: ReduceMotion.Never }),
    );
  }, [chevronRotation, isConfigOpen, reducedMotion]);

  useLayoutEffect(() => {
    const targetOpacity = isSyncing ? 1 : 0;
    syncOpacity.set(
      reducedMotion
        ? targetOpacity
        : withTiming(targetOpacity, {
            duration: duration.fast,
            easing: easing.settle,
            reduceMotion: ReduceMotion.Never,
          }),
    );
  }, [isSyncing, reducedMotion, syncOpacity]);

  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${chevronRotation.get()}deg` }],
  }));

  const syncSubtitleStyle = useAnimatedStyle(() => ({
    opacity: syncOpacity.get(),
  }));

  const canToggleConfig = isConfigured && !isSyncMode;
  const titleRow = (
    <Inline gap="snug" justify="center">
      <ProviderAvatar
        logoKey={logoKey}
        presetProviderId={presetProviderId}
        providerId={providerId}
        providerName={providerName}
        size={HEADER_AVATAR_SIZE}
      />
      <Text className="max-w-44 shrink text-base font-semibold text-foreground" numberOfLines={1}>
        {providerName}
      </Text>
      {canToggleConfig ? (
        <Animated.View pointerEvents="none" style={chevronStyle}>
          <ChevronDownIcon className="size-4 text-muted-foreground" />
        </Animated.View>
      ) : null}
    </Inline>
  );

  const handlePress = () => {
    haptics.selection();
    onToggleConfig();
  };

  return (
    <ContentStack align="center" justify="center">
      {canToggleConfig ? (
        <TactilePressable
          accessibilityHint={t('settings.provider.detail.toggleConfigHint')}
          accessibilityLabel={providerName}
          accessibilityRole="button"
          accessibilityState={{ expanded: isConfigOpen }}
          className="items-center justify-center rounded-full px-2 py-1 active:opacity-70"
          hitSlop={8}
          onPress={handlePress}
          testID="provider-detail-header-title"
        >
          {titleRow}
        </TactilePressable>
      ) : (
        <View
          accessibilityLabel={providerName}
          className="items-center justify-center px-2 py-1"
          testID="provider-detail-header-title"
        >
          {titleRow}
        </View>
      )}
      {isSyncing && !isSyncMode ? (
        <Animated.View
          className="flex-row items-center gap-1"
          pointerEvents="none"
          style={syncSubtitleStyle}
          testID="provider-detail-sync-subtitle"
        >
          <Spinner accessibilityLabel={t('settings.provider.detail.syncing')} size="sm" />
          <Text className="text-[11px] leading-3.5 text-muted-foreground" numberOfLines={1}>
            {t('settings.provider.detail.syncing')}
          </Text>
        </Animated.View>
      ) : null}
    </ContentStack>
  );
}
