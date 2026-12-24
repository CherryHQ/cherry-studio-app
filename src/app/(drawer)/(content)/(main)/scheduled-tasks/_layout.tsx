import { useStackAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';

export default function ScheduledTasksLayout() {
  const appearance = useStackAppearance();
  return <Stack screenOptions={appearance.canvas} />;
}
