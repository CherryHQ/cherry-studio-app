import { type DrawerContentComponentProps, Drawer } from 'expo-router/drawer';

import { Sidebar, useSidebarDrawerScreenOptions } from '@/frontend/appShell/sidebar';
import { SidebarSearchPanel } from '@/frontend/features/search/SidebarSearchPanel';

// Keep a stable render callback and render Sidebar as a component so React owns
// its hook lifecycle.
function renderSidebar(props: DrawerContentComponentProps) {
  return <Sidebar navigation={props.navigation} searchPanel={SidebarSearchPanel} />;
}

export default function SidebarDrawer() {
  const screenOptions = useSidebarDrawerScreenOptions();

  return (
    <Drawer drawerContent={renderSidebar} screenOptions={screenOptions}>
      <Drawer.Screen name="(main)" />
    </Drawer>
  );
}
