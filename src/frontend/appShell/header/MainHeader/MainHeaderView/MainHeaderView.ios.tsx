import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import { ProgressiveBlur } from '@cherrystudio/ui/components';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, useIsPreview } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import { useReportChatHeaderHeight } from '@/frontend/appShell/layout';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

import { renderHeaderToolbarItem } from '../../components/HeaderAction';
import { headerScreenOptions } from '../../headerScreenOptions';
import { MainHeaderAgentLabel, MainHeaderAgentSwitch } from '../MainHeaderAgentLabel';
import { useMainHeaderActions } from '../useMainHeaderActions';
import type { MainHeaderViewProps } from './MainHeaderView.types';

const MAX_AGENT_LABEL_WIDTH = 176;
// UIKit adds margins and gaps around the items before deciding whether they fit.
const NATIVE_HEADER_SPACING_BUDGET = 104;
const LEGACY_HEADER_BLUR_BANDS = [{ ratio: 1, intensity: 16 }] as const;
const legacyHeaderBackground = () => <LegacyHeaderBackground />;

/**
 * Route options for a screen that hosts this header, declared with the route so the first frame
 * already has the transparent native toolbar. The view itself only toggles `hidden`, which cannot
 * move content because the toolbar never takes layout space.
 */
export const mainHeaderScreenOptions = {
  ...headerScreenOptions,
  title: '',
  headerTransparent: true,
  headerBackground: isLiquidGlassAvailable ? undefined : legacyHeaderBackground,
  unstable_nativeProps: {
    headerConfig: {
      // Uniwind owns the window appearance. Native-stack's light/dark
      // override cannot update the visible iOS header dynamically.
      experimental_userInterfaceStyle: 'unspecified',
    },
  },
} as const;

export function MainHeaderView({
  agent,
  hidden,
  onAgentPress,
  onAgentSwitch,
  onNewChat,
  actions,
  selection,
}: MainHeaderViewProps) {
  const { t } = useTranslation();
  const isPreview = useIsPreview();
  const { leadingAction, rightActions } = useMainHeaderActions(onNewChat, actions);
  const { width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const actionWidth =
    (leadingAction ? 44 : 0) + rightActions.length * 44 + (onAgentSwitch ? 48 : 0);
  const agentWidth = Math.min(
    MAX_AGENT_LABEL_WIDTH,
    Math.max(40, width - left - right - actionWidth - NATIVE_HEADER_SPACING_BUDGET),
  );
  useReportChatHeaderHeight();
  if (isPreview) {
    return null;
  }

  if (hidden) return <Stack.Screen options={{ headerShown: false }} />;

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: selection ? t('common.selection.count', { count: selection.selectedCount }) : '',
          headerTitleAlign: 'center',
        }}
      />
      <Stack.Toolbar placement="left">
        {selection
          ? renderHeaderToolbarItem(
              {
                key: 'exit-selection',
                type: 'icon',
                accessibilityLabel: t('common.cancel'),
                icon: ArrowLeftIcon,
                nativeIcon: require('@/assets/header-toolbar/arrow-left.png'),
                onPress: selection.onExit,
              },
              actionSurface,
            )
          : leadingAction
            ? renderHeaderToolbarItem(leadingAction, actionSurface)
            : null}
        <Stack.Toolbar.Spacer hidden={Boolean(selection) || !leadingAction || !agent} width={4} />
        {!selection && agent ? (
          <Stack.Toolbar.View>
            <View className={actionSurface.surfaceClassName} style={{ maxWidth: agentWidth }}>
              <MainHeaderAgentLabel agent={agent} onPress={onAgentPress} />
            </View>
          </Stack.Toolbar.View>
        ) : null}
        <Stack.Toolbar.Spacer hidden={Boolean(selection) || !agent || !onAgentSwitch} width={8} />
        {!selection && agent && onAgentSwitch ? (
          <Stack.Toolbar.View>
            <View className={actionSurface.surfaceClassName}>
              <MainHeaderAgentSwitch onPress={onAgentSwitch} />
            </View>
          </Stack.Toolbar.View>
        ) : null}
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        {selection
          ? null
          : rightActions.map((action) => renderHeaderToolbarItem(action, actionSurface))}
      </Stack.Toolbar>
    </>
  );
}

const actionSurface = {
  surfaceClassName: isLiquidGlassAvailable ? undefined : 'rounded-full bg-card/70',
};

/**
 * Systems without the native toolbar's shared glass surface need this fallback.
 * Keep the native toolbar items, with a thin blur and a fading tint behind them so
 * the header remains legible while the message list can still scroll beneath it.
 */
function LegacyHeaderBackground() {
  const { backgroundColor: cardTint } = useResolveClassNames('bg-card/70');
  const { backgroundColor: cardClear } = useResolveClassNames('bg-card/0');
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <ProgressiveBlur edge="top" iosBands={LEGACY_HEADER_BLUR_BANDS} />
      <LinearGradient
        colors={[cardTint ?? 'transparent', cardTint ?? 'transparent', cardClear ?? 'transparent']}
        locations={[0, 0.62, 1]}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
