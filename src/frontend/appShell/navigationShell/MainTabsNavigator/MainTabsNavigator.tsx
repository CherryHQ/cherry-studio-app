import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Tabs } from 'expo-router';
import { Platform } from 'react-native';

import { mainTabsRouterOverride } from '../mainTabsRouter';
import { MAIN_TAB_ROUTES } from '../manifest';
import { renderModuleStack } from './ModuleStackProvider';

const renderNoTabBar = () => null;

/**
 * Hidden keep-alive tab navigator for top-level destinations inside `(main)`.
 * Detaching inactive tab Fragments on Android removes off-screen tabs from `ViewRootImpl`
 * (avoiding RN 0.88 `display: 'none'` -> `View.INVISIBLE` window-insets and focus-scan cost)
 * while Expo Router and `lazy: true` preserve visited tab React state.
 */
export function MainTabsNavigator() {
  const { tabs: screenOptions } = useStackAppearance();

  return (
    <Tabs
      backBehavior="history"
      detachInactiveScreens={Platform.OS === 'android'}
      screenLayout={renderModuleStack}
      screenOptions={screenOptions}
      tabBar={renderNoTabBar}
      UNSTABLE_router={mainTabsRouterOverride}
    >
      {MAIN_TAB_ROUTES.map((name) => (
        <Tabs.Screen key={name} name={name} />
      ))}
    </Tabs>
  );
}
