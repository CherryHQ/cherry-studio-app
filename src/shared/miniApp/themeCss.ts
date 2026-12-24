/**
 * Generates Cherry Mobile's `/__cherry/theme.css` contract matching Cherry Studio Desktop's
 * stable Shadcn + Cherry product semantic CSS variables, backed by Cherry Mobile's Geist palette.
 */
export function buildMiniAppThemeCss(colorScheme: 'light' | 'dark'): string {
  return `/* Cherry Studio MiniApp Theme Contract */
:root {
  color-scheme: ${colorScheme === 'dark' ? 'dark light' : 'light dark'};
  --radius: 0.5rem;
  --background-100: oklch(1 0 0);
  --background-200: oklch(0.984 0 0);
  --gray-100: oklch(0.961 0 0);
  --gray-200: oklch(0.94 0 0);
  --gray-800: oklch(0.59 0 0);
  --gray-900: oklch(0.42 0 0);
  --gray-1000: oklch(0.205 0 0);
  --gray-alpha-100: oklch(0 0 0 / 0.05);
  --gray-alpha-200: oklch(0 0 0 / 0.081);
  --gray-alpha-500: oklch(0 0 0 / 0.21);
  --blue-100: oklch(0.9732 0.0141 251.56);
  --blue-400: oklch(0.9158 0.0473 245.116);
  --blue-700: oklch(0.5761 0.2508 258.23);
  --blue-900: oklch(0.5318 0.2399 256.99);
  --blue-1000: oklch(0.2667 0.1099 254.34);
  --green-100: oklch(0.9759 0.0289 145.42);
  --green-400: oklch(0.9149 0.0976 146.24);
  --green-900: oklch(0.5175 0.1453 147.65);
  --green-1000: oklch(0.2915 0.1197 147.38);
  --amber-100: oklch(0.9748 0.0331 85.79);
  --amber-400: oklch(0.9102 0.1322 88.25);
  --amber-900: oklch(0.5279 0.1496 54.65);
  --amber-1000: oklch(0.3083 0.099 45.48);
  --red-100: oklch(0.965 0.0223 13.09);
  --red-400: oklch(0.9151 0.0471 19.8);
  --red-700: oklch(0.6256 0.2524 23.03);
  --red-1000: oklch(0.248 0.1041 18.86);
  --indigo-700: oklch(0.52 0.17 275);
  --violet-700: oklch(0.58 0.15 305);
  --cyan-700: oklch(0.53 0.1 215);

  --background: #f5f5f5;
  --background-subtle: var(--background-200);
  --foreground: var(--gray-1000);
  --foreground-tertiary: var(--gray-800);
  --card: var(--background-100);
  --card-foreground: var(--gray-1000);
  --popover: var(--background-100);
  --popover-foreground: var(--gray-1000);
  --primary: var(--green-900);
  --primary-foreground: var(--background-100);
  --secondary: var(--gray-alpha-100);
  --secondary-foreground: var(--gray-1000);
  --muted: var(--gray-alpha-100);
  --muted-foreground: var(--gray-900);
  --accent: var(--gray-alpha-100);
  --accent-foreground: var(--gray-1000);
  --destructive: var(--red-700);
  --destructive-foreground: oklch(1 0 0);
  --border: var(--gray-alpha-200);
  --border-subtle: var(--gray-alpha-100);
  --border-strong: var(--gray-alpha-500);
  --input: var(--gray-alpha-200);
  --ring: color-mix(in srgb, var(--primary) 40%, transparent);
  --link: var(--blue-900);
  --success: var(--green-900);
  --success-subtle: var(--green-100);
  --success-subtle-foreground: var(--green-1000);
  --success-border: var(--green-400);
  --warning: var(--amber-900);
  --warning-subtle: var(--amber-100);
  --warning-subtle-foreground: var(--amber-1000);
  --warning-border: var(--amber-400);
  --info: var(--blue-700);
  --info-subtle: var(--blue-100);
  --info-subtle-foreground: var(--blue-1000);
  --info-border: var(--blue-400);
  --error: var(--red-700);
  --error-subtle: var(--red-100);
  --error-subtle-foreground: var(--red-1000);
  --error-border: var(--red-400);
  --chart-1: var(--indigo-700);
  --chart-2: var(--violet-700);
  --chart-3: var(--cyan-700);
  --chart-4: var(--blue-900);
  --chart-5: var(--gray-900);
  --brand: #ff5757;
}

.dark {
  --background-100: oklch(0 0 0);
  --background-200: oklch(0.027 0 0);
  --gray-100: oklch(0.218 0 0);
  --gray-200: oklch(0.239 0 0);
  --gray-800: oklch(0.59 0 0);
  --gray-900: oklch(0.706 0 0);
  --gray-1000: oklch(0.946 0 0);
  --gray-alpha-100: oklch(1 0 0 / 0.07);
  --gray-alpha-200: oklch(1 0 0 / 0.09);
  --gray-alpha-500: oklch(1 0 0 / 0.24);
  --blue-100: oklch(0.2217 0.069 259.89);
  --blue-400: oklch(0.341 0.121 254.74);
  --blue-700: oklch(0.5761 0.2321 258.23);
  --blue-900: oklch(0.717 0.1648 250.794);
  --blue-1000: oklch(0.9675 0.0179 242.423);
  --green-100: oklch(0.2309 0.0716 149.68);
  --green-400: oklch(0.3439 0.1039 147.78);
  --green-900: oklch(0.731 0.2158 148.29);
  --green-1000: oklch(0.9676 0.056 154.18);
  --amber-100: oklch(0.2246 0.0538 76.04);
  --amber-400: oklch(0.3553 0.0903 66.297);
  --amber-900: oklch(0.7721 0.1991 64.28);
  --amber-1000: oklch(0.967 0.0418 84.59);
  --red-100: oklch(0.221 0.0657 15.11);
  --red-400: oklch(0.3527 0.1273 21.23);
  --red-700: oklch(0.6256 0.2234 23.03);
  --red-1000: oklch(0.956 0.0293 6.61);
  --indigo-700: oklch(0.76 0.12 275);
  --violet-700: oklch(0.79 0.12 305);
  --cyan-700: oklch(0.77 0.1 215);

  --background: var(--background-100);
  --card: var(--gray-100);
  --popover: var(--gray-100);
}

*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background-color: var(--background);
  color: var(--foreground);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  -webkit-text-size-adjust: 100%;
  -webkit-tap-highlight-color: transparent;
}
body {
  padding-bottom: max(env(safe-area-inset-bottom, 0px), var(--cherry-dock-inset, 0px));
}
`;
}
