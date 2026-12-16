import { useNavigationTheme } from '@cherrystudio/ui/layout';
import { DefaultTheme, ThemeProvider } from 'expo-router';

type NavigationThemeProviderProps = {
  children: React.ReactNode;
};

export function NavigationThemeProvider({ children }: NavigationThemeProviderProps) {
  const navigationTheme = useNavigationTheme(DefaultTheme);
  return <ThemeProvider value={navigationTheme}>{children}</ThemeProvider>;
}
