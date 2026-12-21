import { useMemo, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { resolveTypographyScale, type TypographySizeStep } from '../utils/typography-scale';
import { useProductColorScheme, useThemeColor } from '../utils/use-theme-color';
import { layoutWidths } from './content-width';

// Touch-sized toolbar controls; the package default is 1.75rem.
const TOOLBAR_BUTTON_SIZE = '2.75rem';

/** Hand the embedded reader its CSS variables without loading its protocol in CherryUI. */
export function useDocumentAppearance(bottomInset?: number) {
  const theme = useProductColorScheme();
  const { bottom } = useSafeAreaInsets();
  const [background, foreground, primary, secondary, mutedForeground, border, borderSubtle, ring] =
    useThemeColor([
      'background',
      'foreground',
      'primary',
      'secondary',
      'muted-foreground',
      'border',
      'border-subtle',
      'ring',
    ]);

  return {
    isDark: theme === 'dark',
    style: {
      '--background': background,
      '--foreground': foreground,
      '--primary': primary,
      // CherryUI standardizes on `secondary` for neutral secondary surfaces.
      '--muted': secondary,
      '--muted-foreground': mutedForeground,
      '--border': border,
      '--border-subtle': borderSubtle,
      '--ring': ring,
      '--file-preview-toolbar-button-size': TOOLBAR_BUTTON_SIZE,
      '--file-preview-bottom-inset': `${bottomInset ?? bottom}px`,
    },
  };
}

/** A white page always uses dark ink. A card follows the product palette. */
export function useWatermarkAppearance(surface: 'card' | 'white') {
  const theme = useProductColorScheme();
  const [background, foreground, brandColor] = useThemeColor([
    surface === 'card' ? 'card' : 'constant-white',
    surface === 'card' ? 'foreground' : 'constant-black',
    'brand',
  ]);

  const logoTheme = surface === 'card' ? theme : 'light';
  return { background, foreground, brandColor, logoTheme } as const;
}

type ExportAppearanceOptions = {
  fontStep: TypographySizeStep;
  imageWidth?: number;
  isMessageCard: boolean;
};

/** Freeze font metrics for a capture. Keep the colors stable across unrelated host renders. */
export function useExportAppearance({
  fontStep,
  imageWidth,
  isMessageCard,
}: ExportAppearanceOptions) {
  const theme = useProductColorScheme();
  const [typography] = useState(() => {
    const { base, sm, lg, xl } = resolveTypographyScale(fontStep);
    return { base, sm, lg, xl };
  });
  const [
    card,
    pageBackground,
    foreground,
    muted,
    tertiary,
    border,
    subtleBorder,
    link,
    bubble,
    secondary,
    codeBlock,
    inlineCode,
    inlineCodeForeground,
  ] = useThemeColor([
    'card',
    'background',
    'foreground',
    'muted-foreground',
    'foreground-tertiary',
    'border',
    'border-subtle',
    'link',
    'chat-user',
    'secondary',
    'code-block',
    'inline-code',
    'inline-code-foreground',
  ]);
  const background = isMessageCard && theme === 'dark' ? pageBackground : card;

  const colors = useMemo(
    () => ({
      background,
      foreground,
      muted,
      tertiary,
      border,
      subtleBorder,
      link,
      bubble,
      secondary,
      codeBlock,
      inlineCode,
      inlineCodeForeground,
    }),
    [
      background,
      foreground,
      muted,
      tertiary,
      border,
      subtleBorder,
      link,
      bubble,
      secondary,
      codeBlock,
      inlineCode,
      inlineCodeForeground,
    ],
  );
  return { colorScheme: theme, width: imageWidth ?? layoutWidths.reading, typography, colors };
}
