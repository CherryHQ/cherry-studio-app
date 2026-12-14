import { ReadingFrame, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

export default function OnboardingLayout() {
  const appearance = useStackAppearance();

  return (
    <Stack screenLayout={ReadingFrame} screenOptions={appearance.hidden}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
    </Stack>
  );
}
