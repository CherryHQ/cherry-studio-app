import { ReadingFrame, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

export default function HomeStackLayout() {
  const appearance = useStackAppearance();

  return (
    <Stack screenLayout={ReadingFrame} screenOptions={appearance.home}>
      <Stack.Screen name="ai-usage" />
      <Stack.Screen name="ai-usage-records" options={appearance.form} />
    </Stack>
  );
}
