import {
  createContext,
  Fragment,
  memo,
  type PropsWithChildren,
  type ReactElement,
  type ReactNode,
  use,
  useCallback,
  useMemo,
  useState,
} from 'react';
import { Platform, View } from 'react-native';
import {
  EnrichedMarkdownText,
  type LinkPressEvent,
  type MarkdownStyle,
} from 'react-native-enriched-markdown';
import { StreamdownText } from 'react-native-streamdown';
import { useCSSVariable, useResolveClassNames, useUniwind } from 'uniwind';

import { normalizeLatexDelimiters } from '../../../markdown';
import { splitMarkdownBlocks } from '../../../markdown/split-markdown-blocks';
import { createStreamingProseSplitter } from '../../../markdown/split-streaming-prose';
import { resolveTypographyScale, type TypographySizeStep } from '../../../utils/typography-scale';
import {
  FullscreenContentFrame,
  FullscreenContentTrigger,
} from '../../fullscreen-content-viewer/fullscreen-content-trigger';
import { resolveSyntaxColors } from '../utils/syntax-colors';

const StreamingMarkdown = memo(StreamdownText);
const EMPTY_BLOCK_RENDERERS: Readonly<Record<string, MarkdownBlockRenderer>> = {};

const MD4C_FLAGS = { latexMath: true, superscript: true, underline: false } as const;

const markdownThemeVariables = [
  '--color-foreground',
  '--color-background',
  '--color-primary',
  '--color-muted-foreground',
  '--color-foreground-tertiary',
  '--color-link',
  '--color-border',
  '--color-secondary',
  '--color-selection-highlight',
  '--color-code-block',
  '--color-inline-code',
  '--color-inline-code-foreground',
  '--font-mono',
];

/**
 * Native copy menus are presented by the renderer itself, on text selections and
 * on Markdown tables. Their labels are product copy, so product code passes them
 * in translated; omitting them leaves the library's English defaults, which is
 * only ever acceptable in stories.
 */
export type MarkdownSelectionMenuLabels = {
  copy: string;
  copyAsMarkdown: string;
  copyCell?: string;
  copyRow?: string;
};

export type MarkdownAccessibilityLabels = {
  codeBlock?: {
    unwrap: string;
    wrap: string;
  };
  table?: {
    expand: string;
  };
};

export type MarkdownTableExpandEvent = {
  markdown: string;
  tableKey: string;
};

/** One app action shown beside Copy in the native menu of selected text. */
export type MarkdownSelectionAction = {
  label: string;
  onPress: (selectedText: string) => void;
};

export type MarkdownBlockRenderer = ((block: {
  /** Stable per-language fence ordinal within this Markdown body. */
  blockKey: string;
  source: string;
  /** Only the active, unfinished fence streams. Earlier blocks are already settled. */
  isStreaming: boolean;
  fallback: ReactElement;
}) => ReactNode) & {
  /** Opt into receiving a growing fence with this safe fallback until the block closes. */
  streamingFallback?: ReactElement;
};

export type MarkdownTextProps = {
  accessibilityLabels?: MarkdownAccessibilityLabels;
  /**
   * URL prefix of inline citation markers. Citations annotate the answer rather
   * than navigate away from it, so they render in a low-emphasis neutral instead
   * of the link color.
   */
  citationLinkPrefix?: string;
  fontSizeStep: TypographySizeStep;
  isStreaming?: boolean;
  markdown: string;
  /** Optional handler enabling a compact fullscreen expand trigger above settled GFM tables. */
  onExpandTable?: (event: MarkdownTableExpandEvent) => void;
  onLinkPress: (url: string) => void;
  /** Lowercase fence languages. Omit to keep native Markdown rendering for the whole document. */
  blockRenderers?: Readonly<Record<string, MarkdownBlockRenderer>>;
  /**
   * Defaults to `false` so native text selection never intercepts drawer horizontal pan or
   * vertical transcript scrolling. Pass `true` only inside dedicated selection/detail surfaces.
   */
  selectable?: boolean;
  selectionAction?: MarkdownSelectionAction;
  selectionMenuLabels?: MarkdownSelectionMenuLabels;
};

/**
 * Block spacing lives entirely in `marginBottom`. iOS collapses adjacent block
 * margins while Android sums them, so a block that also set `marginTop` would
 * render a different rhythm per platform; bottom-only spacing is identical on
 * both and keeps a message that opens with a heading from starting with a gap.
 */
function createMarkdownTypographyStyle(
  fontSizeStep: TypographySizeStep,
  { monoFontFamily, blockRadius, headingWeight, markerWeight }: MarkdownTheme,
): MarkdownStyle {
  const scale = resolveTypographyScale(fontSizeStep);
  const prose = { ...scale.base, lineHeight: scale.base.lineHeight + 2 };

  return {
    paragraph: { ...prose, marginBottom: 12, marginTop: 0 },
    h1: { ...scale.xl, fontWeight: headingWeight, marginBottom: 10, marginTop: 0 },
    h2: { ...scale.lg, fontWeight: headingWeight, marginBottom: 8, marginTop: 0 },
    h3: { ...scale.base, fontWeight: headingWeight, marginBottom: 8, marginTop: 0 },
    h4: { ...scale.base, fontWeight: headingWeight, marginBottom: 6, marginTop: 0 },
    h5: { ...scale.base, fontWeight: headingWeight, marginBottom: 6, marginTop: 0 },
    h6: { ...scale.sm, fontWeight: headingWeight, marginBottom: 6, marginTop: 0 },
    blockquote: {
      ...prose,
      borderRadius: 0,
      borderWidth: 3,
      gapWidth: 12,
      marginBottom: 12,
      marginTop: 0,
      padding: 2,
    },
    list: {
      ...prose,
      bulletSize: 6,
      gapWidth: 10,
      itemSpacing: 6,
      marginBottom: 12,
      marginLeft: 8,
      marginTop: 0,
      markerFontWeight: markerWeight,
      // Floors every marker column to the width an ordered list reserves for
      // "99." so bullet, number and task items all start their text on the
      // same edge instead of bullets hugging the paragraph margin.
      markerMinWidth: Math.ceil(scale.base.fontSize * 1.5),
    },
    code: { fontFamily: monoFontFamily, fontSize: scale.sm.fontSize },
    codeBlock: {
      ...scale.sm,
      borderRadius: blockRadius,
      borderWidth: 0,
      fontFamily: monoFontFamily,
      marginBottom: 12,
      marginTop: 0,
      padding: 14,
    },
    table: {
      ...scale.sm,
      borderRadius: blockRadius,
      borderWidth: 1,
      cellPaddingHorizontal: 12,
      cellPaddingVertical: 9,
      marginBottom: 12,
      marginTop: 0,
    },
    math: {
      fontSize: scale.base.fontSize,
      marginBottom: 12,
      marginTop: 0,
      padding: 12,
      textAlign: 'center',
    },
  };
}

export function MarkdownText(props: MarkdownTextProps) {
  return <MarkdownContent {...props} />;
}

function useMarkdownTheme() {
  const { theme } = useUniwind();
  const block = useResolveClassNames('rounded-xl');
  const small = useResolveClassNames('rounded-sm');
  const blockRadius = typeof block.borderRadius === 'number' ? block.borderRadius : undefined;
  const smallRadius = typeof small.borderRadius === 'number' ? small.borderRadius : undefined;
  const headingWeight = String(useResolveClassNames('font-semibold').fontWeight ?? '600');
  const markerWeight = String(useResolveClassNames('font-medium').fontWeight ?? '500');
  const [
    foregroundValue,
    backgroundValue,
    primaryValue,
    mutedForegroundValue,
    foregroundTertiaryValue,
    linkValue,
    borderValue,
    secondaryValue,
    selectionHighlightValue,
    codeBlockValue,
    inlineCodeValue,
    inlineCodeForegroundValue,
    monoFontFamilyValue,
  ] = useCSSVariable(markdownThemeVariables);
  const foreground = resolveCSSString(foregroundValue);
  const background = resolveCSSString(backgroundValue);
  const primary = resolveCSSString(primaryValue);
  const mutedForeground = resolveCSSString(mutedForegroundValue);
  const foregroundTertiary = resolveCSSString(foregroundTertiaryValue);
  const link = resolveCSSString(linkValue);
  const border = resolveCSSString(borderValue);
  const secondary = resolveCSSString(secondaryValue);
  const selectionHighlight = resolveCSSString(selectionHighlightValue);
  const codeBlock = resolveCSSString(codeBlockValue);
  const inlineCode = resolveCSSString(inlineCodeValue);
  const inlineCodeForeground = resolveCSSString(inlineCodeForegroundValue);
  const monoFontFamily = resolveCSSString(monoFontFamilyValue, 'GeistMono-Regular');
  return useMemo(
    () => ({
      background,
      blockRadius,
      smallRadius,
      headingWeight,
      markerWeight,
      border,
      codeBlock,
      foreground,
      foregroundTertiary,
      inlineCode,
      inlineCodeForeground,
      link,
      monoFontFamily,
      mutedForeground,
      primary,
      secondary,
      selectionHighlight,
      theme,
    }),
    [
      background,
      blockRadius,
      smallRadius,
      headingWeight,
      markerWeight,
      border,
      codeBlock,
      foreground,
      foregroundTertiary,
      inlineCode,
      inlineCodeForeground,
      link,
      monoFontFamily,
      mutedForeground,
      primary,
      secondary,
      selectionHighlight,
      theme,
    ],
  );
}

type MarkdownTheme = ReturnType<typeof useMarkdownTheme>;
const MarkdownThemeContext = createContext<MarkdownTheme | null>(null);
// Keyed by the immutable MarkdownTheme snapshot rather than stored on it: React Compiler hoists
// zero-arg `new Map()` inside `useMemo` to a permanent slot, which would reuse stale dark/light
// styles across theme switches.
const markdownStyleCache = new WeakMap<MarkdownTheme, Map<string, MarkdownStyle>>();

export function MarkdownStyleProvider({ children }: PropsWithChildren) {
  const theme = useMarkdownTheme();
  return <MarkdownThemeContext value={theme}>{children}</MarkdownThemeContext>;
}

function getMarkdownStyle(
  sharedTheme: MarkdownTheme,
  fontSizeStep: TypographySizeStep,
  citationLinkPrefix: string | undefined,
): MarkdownStyle {
  const {
    background,
    border,
    codeBlock,
    foreground,
    foregroundTertiary,
    inlineCode,
    inlineCodeForeground,
    link,
    blockRadius,
    smallRadius,
    mutedForeground,
    primary,
    secondary,
    theme,
  } = sharedTheme;
  let styleCache = markdownStyleCache.get(sharedTheme);
  if (!styleCache) {
    styleCache = new Map();
    markdownStyleCache.set(sharedTheme, styleCache);
  }
  const key = `${fontSizeStep}|${citationLinkPrefix ?? ''}`;
  const cached = styleCache.get(key);
  if (cached) return cached;

  const typography = createMarkdownTypographyStyle(fontSizeStep, sharedTheme);

  const style: MarkdownStyle = {
    ...typography,
    paragraph: { ...typography.paragraph, color: foreground },
    h1: { ...typography.h1, color: foreground },
    h2: { ...typography.h2, color: foreground },
    h3: { ...typography.h3, color: foreground },
    h4: { ...typography.h4, color: foreground },
    h5: { ...typography.h5, color: foreground },
    h6: { ...typography.h6, color: foreground },
    blockquote: {
      ...typography.blockquote,
      backgroundColor: 'transparent',
      borderColor: border,
      color: mutedForeground,
    },
    list: {
      ...typography.list,
      bulletColor: foreground,
      color: foreground,
      markerColor: foreground,
    },
    code: {
      ...typography.code,
      backgroundColor: inlineCode,
      borderColor: inlineCode,
      color: inlineCodeForeground,
    },
    codeBlock: {
      ...typography.codeBlock,
      backgroundColor: codeBlock,
      borderColor: border,
      color: foreground,
      syntaxColors: resolveSyntaxColors(theme, mutedForeground),
    },
    link: { color: link, underline: false },
    linkVariants: citationLinkPrefix
      ? { [`^${escapeRegExp(citationLinkPrefix)}`]: { color: foregroundTertiary } }
      : undefined,
    strong: { color: foreground },
    em: { color: foreground },
    strikethrough: { color: mutedForeground },
    underline: { color: foreground },
    image: {
      borderRadius: blockRadius,
      marginBottom: 12,
      marginTop: 0,
      maxHeight: 320,
      resizeMode: 'contain',
    },
    thematicBreak: { color: border, height: 1, marginBottom: 12, marginTop: 0 },
    table: {
      ...typography.table,
      borderColor: border,
      color: foreground,
      headerBackgroundColor: secondary,
      headerTextColor: foreground,
      rowEvenBackgroundColor: background,
      rowOddBackgroundColor: background,
    },
    taskList: {
      borderColor: mutedForeground,
      checkedColor: primary,
      checkedTextColor: mutedForeground,
      checkmarkColor: background,
      checkboxBorderRadius: smallRadius,
      checkboxSize: 16,
    },
    math: { ...typography.math, backgroundColor: 'transparent', color: foreground },
    inlineMath: { color: foreground },
    highlight: { backgroundColor: secondary, color: foreground },
    spoiler: { color: mutedForeground, solid: { borderRadius: smallRadius } },
    superscript: { baselineOffsetScale: 0.3, fontScale: 0.75 },
  };
  styleCache.set(key, style);
  return style;
}

type MarkdownContentProps = MarkdownTextProps & {
  enableBlockContextMenu?: boolean;
  flavor?: 'commonmark' | 'github';
};

/** Private shared renderer. Standalone CodeBlock owns its header and exact-source copy. */
export function MarkdownContent(props: MarkdownContentProps) {
  const sharedTheme = use(MarkdownThemeContext);
  return sharedTheme ? (
    <ThemedMarkdownContent {...props} sharedTheme={sharedTheme} />
  ) : (
    <StandaloneMarkdownContent {...props} />
  );
}

function StandaloneMarkdownContent(props: MarkdownContentProps) {
  const theme = useMarkdownTheme();
  return <ThemedMarkdownContent {...props} sharedTheme={theme} />;
}

function ThemedMarkdownContent({
  accessibilityLabels,
  citationLinkPrefix,
  enableBlockContextMenu,
  flavor = 'github',
  fontSizeStep,
  isStreaming = false,
  markdown,
  onExpandTable,
  onLinkPress,
  blockRenderers,
  selectable = false,
  selectionAction,
  selectionMenuLabels,
  sharedTheme,
}: MarkdownContentProps & { sharedTheme: MarkdownTheme }) {
  const [hasStreamed, setHasStreamed] = useState(isStreaming);
  if (isStreaming && !hasStreamed) {
    setHasStreamed(true);
  }
  // A streamed block keeps the same renderer type for its full lifetime. Switching
  // component types at terminal status remounts the whole Markdown subtree and
  // invalidates the list's measured height and native selection state.
  // Its native streaming mode still ends with the part, releasing pending tail
  // blocks and forcing a final layout even when the Markdown hasn't changed.
  const MarkdownRenderer = isStreaming || hasStreamed ? StreamingMarkdown : EnrichedMarkdownText;
  const handleLinkPress = useCallback(({ url }: LinkPressEvent) => onLinkPress(url), [onLinkPress]);
  const selectionMenuConfig = useMemo(
    () =>
      selectionMenuLabels && {
        copy: { label: selectionMenuLabels.copy },
        copyAsMarkdown: { label: selectionMenuLabels.copyAsMarkdown },
        copyCell:
          selectionMenuLabels.copyCell === undefined
            ? undefined
            : { label: selectionMenuLabels.copyCell },
        copyRow:
          selectionMenuLabels.copyRow === undefined
            ? undefined
            : { label: selectionMenuLabels.copyRow },
      },
    [selectionMenuLabels],
  );
  const contextMenuItems = useMemo(
    () =>
      selectionAction && [
        {
          text: selectionAction.label,
          onPress: ({ text }: { text: string }) => selectionAction.onPress(text),
        },
      ],
    [selectionAction],
  );
  const markdownStyle = getMarkdownStyle(sharedTheme, fontSizeStep, citationLinkPrefix);
  const { mutedForeground, secondary, selectionHighlight } = sharedTheme;

  const normalizedMarkdown = useMemo(
    () => normalizeLatexDelimiters(markdown, isStreaming),
    [isStreaming, markdown],
  );

  const codeBlockLabels = accessibilityLabels?.codeBlock;
  const rendererAccessibilityLabels = useMemo(
    () => (codeBlockLabels ? { codeBlock: codeBlockLabels } : undefined),
    [codeBlockLabels],
  );
  const splitStreamingProse = useMemo(
    () => (hasStreamed ? createStreamingProseSplitter() : undefined),
    [hasStreamed],
  );
  const parts = useMemo(() => {
    if (!blockRenderers && !onExpandTable) return undefined;
    const blocks = splitMarkdownBlocks(
      normalizedMarkdown,
      isStreaming,
      blockRenderers ?? EMPTY_BLOCK_RENDERERS,
      { splitTables: Boolean(onExpandTable) },
    );
    return splitStreamingProse ? splitStreamingProse(blocks) : blocks;
  }, [isStreaming, normalizedMarkdown, blockRenderers, onExpandTable, splitStreamingProse]);

  // Remount native markdown views when the active theme changes so already-mounted
  // conversations never retain stale dark/light foreground colors in cached segments.
  const renderMarkdown = (markdown: string, key: string, isTail: boolean) => (
    <MarkdownRenderer
      key={`${sharedTheme.theme}:${key}`}
      accessibilityLabels={rendererAccessibilityLabels}
      allowTrailingMargin={false}
      contextMenuItems={selectable ? contextMenuItems : undefined}
      enableBlockContextMenu={enableBlockContextMenu}
      flavor={flavor}
      markdown={markdown}
      markdownStyle={markdownStyle}
      md4cFlags={MD4C_FLAGS}
      onLinkPress={handleLinkPress}
      selectable={selectable}
      // iOS derives the translucent highlight and handles from one opaque tint.
      selectionColor={
        Platform.OS === 'android'
          ? selectionHighlight
          : Platform.OS === 'ios'
            ? mutedForeground
            : secondary
      }
      selectionHandleColor={mutedForeground}
      selectionMenuConfig={selectionMenuConfig}
      streamingAnimation={isStreaming && isTail}
    />
  );

  if (!parts) return renderMarkdown(normalizedMarkdown, '0', true);

  // The wrapper stays mounted while fences complete, so streamed segments keep their native views.
  // Each segment drops its trailing margin. Restore the 12-point paragraph or code block gap.
  return (
    <View className="gap-3">
      {parts.map((part, index) => {
        const isTail = index === parts.length - 1;
        if (part.kind === 'markdown') return renderMarkdown(part.markdown, part.key, isTail);
        if (part.kind === 'table') {
          const tableNode = renderMarkdown(part.markdown, part.key, isTail);
          if (!onExpandTable) return <Fragment key={part.key}>{tableNode}</Fragment>;
          return (
            <FullscreenContentFrame
              key={part.key}
              inset="tight"
              trigger={
                <FullscreenContentTrigger
                  accessibilityLabel={accessibilityLabels?.table?.expand ?? 'Fullscreen'}
                  onPress={() => onExpandTable({ markdown: part.markdown, tableKey: part.key })}
                  testID="markdown-table-expand"
                />
              }
            >
              {tableNode}
            </FullscreenContentFrame>
          );
        }
        const renderBlock = blockRenderers?.[part.language];
        if (!renderBlock) return renderMarkdown(part.markdown, part.key, isTail);
        return (
          <Fragment key={part.key}>
            {renderBlock({
              blockKey: part.key,
              source: part.source,
              isStreaming: !!part.pending,
              fallback: part.pending
                ? (renderBlock.streamingFallback ?? <></>)
                : renderMarkdown(part.markdown, part.key, isTail),
            })}
          </Fragment>
        );
      })}
    </View>
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveCSSString(value: number | string | undefined, fallback = 'invalid'): string {
  return typeof value === 'string' ? value : fallback;
}
