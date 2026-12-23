import { ReadingFrame, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

export default function OnboardingLayout() {
  const appearance = useStackAppearance();

  return (
    <Stack screenLayout={ReadingFrame} screenOptions={appearance.onboarding}>
      <Stack.Screen name="index" />
      <Stack.Screen name="provider-sync" options={appearance.instant} />
      <Stack.Screen name="subscription" options={appearance.instant} />
      <Stack.Screen name="device-connections/index" options={appearance.instant} />
      <Stack.Screen name="device-connections/pair" options={appearance.instant} />
      <Stack.Screen name="device-connections/scan" options={appearance.instant} />
    </Stack>
  );
}
