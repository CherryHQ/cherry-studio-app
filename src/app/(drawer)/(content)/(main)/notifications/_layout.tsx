import { ReadingFrame, useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

export const unstable_settings = { anchor: 'index' };

export default function NotificationsLayout() {
  const appearance = useStackAppearance();
  return (
    <Stack screenLayout={ReadingFrame} screenOptions={appearance.form}>
      <Stack.Screen name="index" />
      <Stack.Screen name="[id]" dangerouslySingular />
    </Stack>
  );
}
