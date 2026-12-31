import { BackgroundPressExclusion } from '@ui/components/background-press';
import { CardMathText } from '@ui/components/markdown-text/components/math-text';
import { Skeleton } from '@ui/components/skeleton';
import { Typography } from '@ui/components/typography';
import { CardContainer } from '@ui/layout/card-container';
import { Inline } from '@ui/layout/content-stack';
import { KEYBOARD_CLEARANCE_GAP } from '@ui/layout/keyboard-geometry';
import { KeyboardSpacer } from '@ui/layout/keyboard-spacer';
import { SHEET_GEOMETRY, SHEET_SURFACE_STYLE } from '@ui/layout/sheet-geometry';
import type { PropsWithChildren, ReactNode } from 'react';
import { useWindowDimensions, View, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const TOP_CLEARANCE_OFFSET = 72;
const MIN_SHEET_HEIGHT = 240;
// Inline answers share the transcript's surface by default. Only the still-pending
// part is busy. Completed controls stay accessible while their siblings arrive.
export function InlineCard({
  busy,
  children,
  title,
  navigation,
  surface,
  footer,
  loadingLabel,
}: PropsWithChildren<{
  busy?: boolean;
  title?: string;
  navigation?: ReactNode;
  surface?: 'inline' | 'panel';
  footer?: ReactNode;
  loadingLabel?: string;
}>) {
  if (loadingLabel) {
    return (
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={loadingLabel}
        accessibilityState={{ busy: true }}
        className="gap-2"
      >
        <Typography.Description>{loadingLabel}</Typography.Description>
        <Skeleton className="h-3 w-2/3 rounded-md" />
      </View>
    );
  }
  const content = (
    <View className="gap-3" accessibilityState={{ busy }}>
      {title || navigation ? (
        <Inline wrap gap="compact" justify="between">
          {title ? (
            <CardMathText
              accessibilityRole="header"
              fallback={
                <Typography.Heading accessibilityRole="header" fit="compress">
                  {title}
                </Typography.Heading>
              }
              fit="remaining"
              role="heading"
              text={title}
            />
          ) : null}
          {navigation}
        </Inline>
      ) : null}
      {children}
      {busy ? <Skeleton className="h-3 w-1/2 rounded-md" /> : null}
      {footer}
    </View>
  );
  return surface === 'panel' ? <CardContainer bordered>{content}</CardContainer> : content;
}

export function InteractionCardRoot({
  avoidKeyboard = true,
  children,
  footer,
  footerBordered = false,
  header,
  onHeightChange,
  testID,
}: {
  avoidKeyboard?: boolean;
  children?: ReactNode;
  footer?: ReactNode;
  footerBordered?: boolean;
  header?: ReactNode;
  onHeightChange?: (height: number) => void;
  testID?: string;
}) {
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, KEYBOARD_CLEARANCE_GAP);
  const maxHeight = Math.max(MIN_SHEET_HEIGHT, windowHeight - insets.top - TOP_CLEARANCE_OFFSET);

  return (
    <BackgroundPressExclusion>
      <View className="w-full self-center shadow-md" style={{ maxWidth: SHEET_GEOMETRY.maxWidth }}>
        <View
          className="w-full overflow-hidden rounded-b-none border-x border-t border-border bg-popover"
          style={[SHEET_SURFACE_STYLE, { maxHeight }]}
          testID={testID}
        >
          <View className="absolute inset-0 dark:bg-secondary" pointerEvents="none" />
          <View
            className="min-h-0 shrink"
            onLayout={
              onHeightChange
                ? (event) => onHeightChange(event.nativeEvent.layout.height)
                : undefined
            }
          >
            {header ? <View className="shrink-0 px-5 pt-4 pb-3">{header}</View> : null}
            {children ? <View className="min-h-0 shrink">{children}</View> : null}
            {footer ? (
              <View
                className={`shrink-0 px-5 ${footerBordered ? 'border-t border-border pt-3' : 'pt-2'}`}
                style={{ paddingBottom: bottomInset }}
              >
                {footer}
              </View>
            ) : (
              <View className="shrink-0" style={{ height: bottomInset }} />
            )}
          </View>
          {avoidKeyboard ? (
            <KeyboardSpacer bottomInset={bottomInset} testID="interaction-dock-keyboard-spacer" />
          ) : null}
        </View>
      </View>
    </BackgroundPressExclusion>
  );
}

const VISIBLE_SLOT_STYLE = { opacity: 1 } as const;
const HIDDEN_SLOT_STYLE = { opacity: 0 } as const;

/** A pending request hides the composer without unmounting its native text field. */
export function ComposerSlot({ hidden, children }: PropsWithChildren<{ hidden: boolean }>) {
  return (
    <View
      accessibilityElementsHidden={hidden}
      className="absolute inset-0"
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      pointerEvents={hidden ? 'none' : 'box-none'}
      style={hidden ? HIDDEN_SLOT_STYLE : VISIBLE_SLOT_STYLE}
      testID="interaction-dock-composer-slot"
    >
      {children}
    </View>
  );
}

export function ComposerStack({ banner, children }: PropsWithChildren<{ banner?: ReactNode }>) {
  return (
    <View className={banner ? 'gap-2' : undefined} pointerEvents="box-none">
      {banner}
      {children}
    </View>
  );
}

export function CardOverlay({ children }: PropsWithChildren) {
  return (
    <View className="absolute right-0 bottom-0 left-0 z-20" pointerEvents="box-none">
      {children}
    </View>
  );
}

export function CardBody({
  children,
  layout = 'question',
}: PropsWithChildren<{ layout?: 'question' | 'approval' | 'static' | 'status' }>) {
  if (layout === 'status') return <View className="px-5 pb-2">{children}</View>;
  if (layout === 'static')
    return <View className="min-h-0 shrink gap-3 px-5 pb-2">{children}</View>;
  return (
    <ScrollView
      className="min-h-0 shrink"
      contentContainerClassName={layout === 'approval' ? 'gap-3 px-5 pb-2' : 'gap-3 px-5 pb-3'}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled={layout === 'approval'}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}
