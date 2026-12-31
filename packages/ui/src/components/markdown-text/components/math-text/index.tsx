import { prepareMathMarkdown } from '@ui/markdown/prepare-math-markdown';
import { type ReactNode, useMemo } from 'react';
import { View } from 'react-native';
import { EnrichedMarkdownText, type MarkdownStyle } from 'react-native-enriched-markdown';
import { useResolveClassNames, useUniwind } from 'uniwind';

type RoleSpec = {
  className: string;
  fontSize: number;
  lineHeight: number;
  fontWeight: string | undefined;
};

// Keep className strings static literals so Uniwind extracts every utility.
const ROLE_SPECS = {
  heading: {
    className: 'text-lg font-semibold text-foreground',
    fontSize: 18,
    lineHeight: 28,
    fontWeight: '600',
  },
  body: {
    className: 'text-base text-foreground',
    fontSize: 16,
    lineHeight: 24,
    fontWeight: undefined,
  },
  bodyMedium: {
    className: 'text-base font-medium text-foreground',
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '500',
  },
  bodyStrong: {
    className: 'text-base font-semibold text-foreground',
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '600',
  },
  compact: {
    className: 'text-sm text-foreground',
    fontSize: 14,
    lineHeight: 20,
    fontWeight: undefined,
  },
  compactMedium: {
    className: 'text-sm font-medium text-foreground',
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  description: {
    className: 'text-sm text-muted-foreground',
    fontSize: 14,
    lineHeight: 20,
    fontWeight: undefined,
  },
  descriptionMedium: {
    className: 'text-sm font-medium text-muted-foreground',
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  caption: {
    className: 'text-xs text-muted-foreground',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: undefined,
  },
  captionMedium: {
    className: 'text-xs font-medium text-foreground',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
} as const satisfies Record<string, RoleSpec>;

export type CardMathRole = keyof typeof ROLE_SPECS;

const CARD_MATH_MD4C_FLAGS = {
  admonitions: false,
  hardSoftBreaks: true,
  highlight: false,
  latexMath: true,
  strikethrough: false,
  subscript: false,
  superscript: false,
  underline: false,
} as const;

export type CardMathTextProps = {
  accessibilityRole?: 'header';
  align?: 'left' | 'center' | 'right';
  fallback: ReactNode;
  fit?: 'remaining';
  interactive?: boolean;
  role: CardMathRole;
  selectable?: boolean;
  text: string;
};

/**
 * Private CherryUI renderer for interactive card copy that may contain LaTeX.
 * Zero-hook fast path returns `fallback` unchanged when no formula is present.
 */
export function CardMathText({ fallback, text, ...rest }: CardMathTextProps) {
  const markdown = prepareMathMarkdown(text);
  if (markdown === null) return fallback;
  return <NativeCardMathText {...rest} markdown={markdown} />;
}

function NativeCardMathText({
  accessibilityRole,
  align,
  fit,
  interactive = true,
  markdown,
  role,
  selectable = false,
}: Omit<CardMathTextProps, 'fallback' | 'text'> & { markdown: string }) {
  const { theme } = useUniwind();
  const spec = ROLE_SPECS[role];
  const resolved = useResolveClassNames(spec.className);

  const fontSize = typeof resolved?.fontSize === 'number' ? resolved.fontSize : spec.fontSize;
  const lineHeight =
    typeof resolved?.lineHeight === 'number' ? resolved.lineHeight : spec.lineHeight;
  const fontWeight =
    resolved?.fontWeight !== undefined ? String(resolved.fontWeight) : spec.fontWeight;
  const color = typeof resolved?.color === 'string' ? resolved.color : undefined;

  const markdownStyle = useMemo<MarkdownStyle>(
    () => ({
      paragraph: {
        color,
        fontSize,
        ...(fontWeight ? { fontWeight } : undefined),
        lineHeight,
        marginBottom: 4,
        marginTop: 0,
        ...(align ? { textAlign: align } : undefined),
      },
      inlineMath: { color },
      math: {
        backgroundColor: 'transparent',
        color,
        fontSize,
        marginBottom: 4,
        marginTop: 0,
        padding: 6,
        textAlign: align ?? 'center',
      },
    }),
    [align, color, fontSize, fontWeight, lineHeight],
  );

  // Remount on theme switch so native RaTeX spans pick up updated foreground colors.
  const content = (
    <EnrichedMarkdownText
      key={theme}
      accessibilityRole={accessibilityRole}
      allowTrailingMargin={false}
      enableBlockContextMenu={false}
      flavor="github"
      markdown={markdown}
      markdownStyle={markdownStyle}
      md4cFlags={CARD_MATH_MD4C_FLAGS}
      selectable={interactive ? selectable : false}
    />
  );

  // Android `TextViewSetup.kt` sets `isClickable = true` even when `selectable={false}`,
  // so non-interactive slots must shield touches to keep parent option rows clickable.
  if (!interactive) {
    return (
      <View
        className={fit === 'remaining' ? 'min-w-0 flex-1' : 'min-w-0 shrink'}
        pointerEvents="none"
      >
        {content}
      </View>
    );
  }

  if (fit === 'remaining') {
    return <View className="min-w-0 flex-1">{content}</View>;
  }

  return content;
}
