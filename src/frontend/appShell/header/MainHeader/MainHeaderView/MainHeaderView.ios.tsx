import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import { Toolbar } from '@cherrystudio/ui/components';
import { toolbarMetrics, useToolbarIdentityWidth } from '@cherrystudio/ui/layout';
import { EdgeGuard } from '@cherrystudio/ui/materials';
import { Stack, useIsPreview } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useReportChatHeaderHeight } from '@/frontend/appShell/layout';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';

import { renderHeaderToolbarItem } from '../../components/HeaderAction';
import { headerScreenOptions } from '../../headerScreenOptions';
import { MainHeaderAgentLabel, MainHeaderAgentSwitch } from '../MainHeaderAgentLabel';
import { useMainHeaderActions } from '../useMainHeaderActions';
import type { MainHeaderViewProps } from './MainHeaderView.types';

/**
 * Route options for a screen that hosts this header, declared with the route so the first frame
 * already has the transparent native toolbar. The view itself only toggles `hidden`, which cannot
 * move content because the toolbar never takes layout space.
 */
export const mainHeaderScreenOptions = {
  ...headerScreenOptions,
  title: '',
  headerTransparent: true,
  headerBackground: isLiquidGlassAvailable ? undefined : EdgeGuard.Toolbar,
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
  const agentWidth = useToolbarIdentityWidth({
    actionCount: Number(Boolean(leadingAction)) + rightActions.length,
    hasAccessory: Boolean(onAgentSwitch),
  });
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
          ? renderHeaderToolbarItem({
              key: 'exit-selection',
              type: 'icon',
              accessibilityLabel: t('common.cancel'),
              icon: ArrowLeftIcon,
              nativeIcon: require('@/assets/header-toolbar/arrow-left.png'),
              onPress: selection.onExit,
            })
          : leadingAction
            ? renderHeaderToolbarItem(leadingAction)
            : null}
        <Stack.Toolbar.Spacer
          hidden={Boolean(selection) || !leadingAction || !agent}
          width={toolbarMetrics.identityGap}
        />
        {!selection && agent ? (
          <Stack.Toolbar.View>
            <Toolbar.Item systemSurface={isLiquidGlassAvailable} maxWidth={agentWidth}>
              <MainHeaderAgentLabel agent={agent} onPress={onAgentPress} />
            </Toolbar.Item>
          </Stack.Toolbar.View>
        ) : null}
        <Stack.Toolbar.Spacer
          hidden={Boolean(selection) || !agent || !onAgentSwitch}
          width={toolbarMetrics.accessoryGap}
        />
        {!selection && agent && onAgentSwitch ? (
          <Stack.Toolbar.View>
            <Toolbar.Item systemSurface={isLiquidGlassAvailable}>
              <MainHeaderAgentSwitch onPress={onAgentSwitch} />
            </Toolbar.Item>
          </Stack.Toolbar.View>
        ) : null}
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        {selection ? null : rightActions.map((action) => renderHeaderToolbarItem(action))}
      </Stack.Toolbar>
    </>
  );
}
