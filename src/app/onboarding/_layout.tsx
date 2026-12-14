import { ReadingFrame, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

import { DesktopPairingProvider } from '@/frontend/features/settings/DeviceConnectionsScreen';

export default function OnboardingLayout() {
  const appearance = useStackAppearance();

  return (
    <DesktopPairingProvider>
      <Stack screenLayout={ReadingFrame} screenOptions={appearance.hidden}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
      </Stack>
    </DesktopPairingProvider>
  );
}
