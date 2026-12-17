import { ReadingFrame, useStackAppearance, routeOptions } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

export default function HomeStackLayout() {
  const appearance = useStackAppearance();

  return (
    <Stack screenLayout={ReadingFrame} screenOptions={appearance.home}>
      <Stack.Screen name="ai-usage" options={routeOptions.fullScreenGesture} />
      <Stack.Screen
        name="ai-usage-details"
        options={{ ...appearance.form, ...routeOptions.fullScreenGesture }}
      />
      <Stack.Screen
        name="ai-usage-records"
        options={{ ...appearance.form, ...routeOptions.fullScreenGesture }}
      />
    </Stack>
  );
}
