/* oxlint-disable react/style-prop-object -- Expo StatusBar style is a string union. */
import { StatusBar } from 'expo-status-bar';
import { useUniwind } from 'uniwind';

/** Match foreground contrast to the nearest scoped surface, including full-screen media. */
export function SurfaceStatusBar() {
  const { theme } = useUniwind();
  return <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />;
}
