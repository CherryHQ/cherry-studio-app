import { MainTabsNavigator } from '@/frontend/appShell/navigationShell';

export const unstable_settings = { initialRouteName: '(chat)' };

export default function MainTabsLayout() {
  return <MainTabsNavigator />;
}
