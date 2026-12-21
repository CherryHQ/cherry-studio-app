import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import { Toolbar } from '@cherrystudio/ui/components';
import { routeOptions, toolbarMetrics } from '@cherrystudio/ui/layout';
import { Stack, useIsPreview } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useReportChatHeaderHeight } from '@/frontend/appShell/layout';

import { renderHeaderToolbarItem } from '../../components/HeaderAction';
import { MainHeaderAgentLabel, MainHeaderAgentSwitch } from '../MainHeaderAgentLabel';
import { useMainHeaderActions } from '../useMainHeaderActions';
import type { MainHeaderViewProps } from './MainHeaderView.types';

/**
 * Route options for a screen that hosts this header, declared with the route so the first frame
 * already has the transparent native toolbar. The view itself only toggles `hidden`, which cannot
 * move content because the toolbar never takes layout space.
 */
export const mainHeaderScreenOptions = Toolbar.iosOptions;

export function MainHeaderView({
  agent,
  agentActivity,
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
  const [headerPressed, setHeaderPressed] = useState(false);
  const handleTitlePressIn = useCallback(() => setHeaderPressed(true), []);
  const handleTitlePressOut = useCallback(() => setHeaderPressed(false), []);
  const renderHeaderTitle = useCallback(
    () =>
      agent && onAgentPress ? (
        <Toolbar.TitleHitArea
          onPress={onAgentPress}
          onPressIn={handleTitlePressIn}
          onPressOut={handleTitlePressOut}
        />
      ) : null,
    [agent, handleTitlePressIn, handleTitlePressOut, onAgentPress],
  );
  useReportChatHeaderHeight();
  if (isPreview) {
    return null;
  }

  if (hidden) return <Stack.Screen options={routeOptions.hidden} />;

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: selection ? t('common.selection.count', { count: selection.selectedCount }) : '',
          headerTitle: !selection && agent ? renderHeaderTitle : undefined,
          headerTitleAlign: 'center',
        }}
      />
      {!selection && agent ? (
        <Toolbar.HangingLabel>
          <MainHeaderAgentLabel
            agent={agent}
            agentActivity={agentActivity}
            onPress={onAgentPress}
            pressed={headerPressed}
          />
        </Toolbar.HangingLabel>
      ) : null}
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
          hidden={Boolean(selection) || !leadingAction || !agent || !onAgentSwitch}
          width={toolbarMetrics.accessoryGap}
        />
        {!selection && agent && onAgentSwitch ? (
          <Stack.Toolbar.View>
            <Toolbar.Item>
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
