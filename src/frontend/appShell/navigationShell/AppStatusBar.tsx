/* oxlint-disable react/style-prop-object -- Expo StatusBar style is a string union. */
import { StatusBar } from 'expo-status-bar';
import { useUniwind } from 'uniwind';

/** Keeps the platform status bar icons readable against the active light/dark app surface. */
export function AppStatusBar() {
  const { theme } = useUniwind();

  return <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />;
}
