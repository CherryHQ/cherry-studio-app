import { StatusBar } from 'expo-status-bar';
import { useUniwind } from 'uniwind';

/** Match foreground contrast to the nearest scoped surface, including full-screen media. */
export function SurfaceStatusBar({ hidden = false }: { hidden?: boolean } = {}) {
  const { theme } = useUniwind();
  return <StatusBar hidden={hidden} style={theme === 'dark' ? 'light' : 'dark'} />;
}
