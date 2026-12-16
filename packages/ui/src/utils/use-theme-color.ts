import type {
  CHERRY_PRODUCT_COLOR_TOKENS,
  SHADCN_PUBLIC_COLOR_TOKENS,
} from '@cherrystudio/design-tokens/contract';
import { useCSSVariable, useUniwind } from 'uniwind';

/** Use the resolved app palette for theme-specific artwork and embedded content. */
export function useProductColorScheme(): 'light' | 'dark' {
  return useUniwind().theme === 'dark' ? 'dark' : 'light';
}

/**
 * Accept only public product and shadcn colour tokens declared with `--color-*` counterparts.
 * Keep the contract import type-only. Its build script must never enter the native bundle.
 */
export type ThemeColorName =
  | (typeof CHERRY_PRODUCT_COLOR_TOKENS)[number]
  | (typeof SHADCN_PUBLIC_COLOR_TOKENS)[number];

type ColorTuple<T extends readonly ThemeColorName[]> = {
  [K in keyof T]: string;
};

export function useThemeColor(name: ThemeColorName): string;
export function useThemeColor<const T extends readonly ThemeColorName[]>(names: T): ColorTuple<T>;
export function useThemeColor(
  names: ThemeColorName | readonly ThemeColorName[],
): string | string[] {
  const isArray = Array.isArray(names);
  const colorNames = isArray ? names : [names];
  const values = useCSSVariable(colorNames.map((name) => `--color-${name}`));
  const resolved = values.map((value) => (typeof value === 'string' ? value : 'invalid'));

  return isArray ? resolved : (resolved[0] ?? 'invalid');
}
