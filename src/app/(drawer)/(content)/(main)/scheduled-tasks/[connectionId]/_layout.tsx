import { useStackAppearance, routeOptions } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import { mainHeaderScreenOptions } from '@/frontend/appShell/header';

export const unstable_settings = { initialRouteName: 'index' };

export default function ScheduledTaskConnectionLayout() {
  const appearance = useStackAppearance();
  return (
    <Stack screenOptions={appearance.detail}>
      <Stack.Screen name="index" options={routeOptions.opaqueHeader} />
      <Stack.Screen
        name="[taskId]/[sessionId]"
        options={{ ...mainHeaderScreenOptions, ...appearance.conversation }}
      />
    </Stack>
  );
}
