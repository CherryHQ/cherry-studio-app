import type { PropsWithChildren, ReactNode } from 'react';
import { useWindowDimensions, View, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CardContainer } from '../../layout/card-container';
import { KEYBOARD_CLEARANCE_GAP } from '../../layout/keyboard-geometry';
import { KeyboardSpacer } from '../../layout/keyboard-spacer';
import { SHEET_GEOMETRY, SHEET_SURFACE_STYLE } from '../../layout/sheet-geometry';
import { INLINE_SCROLL_INSETS } from '../../layout/spacing';
import { BackgroundPressExclusion } from '../background-press';
import { Skeleton } from '../skeleton';
import { Typography } from '../typography';

const TOP_CLEARANCE_OFFSET = 72;
const MIN_SHEET_HEIGHT = 240;

// Keep the title and action reachable while a long form scrolls inside the chat.
export function InlineCard({
  busy = false,
  children,
  title,
  footer,
  loadingLabel,
}: PropsWithChildren<{
  busy?: boolean;
  title?: string;
  footer?: ReactNode;
  loadingLabel?: string;
}>) {
  const { height } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const maxHeight = Math.max(120, Math.min(560, Math.round((height - top - bottom) / 2)));
  return (
    <CardContainer bordered className="gap-3">
      {loadingLabel ? (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={loadingLabel}
          accessibilityState={{ busy: true }}
          className="justify-between gap-3"
          style={{ minHeight: Math.min(maxHeight, 180) }}
        >
          <Typography.Description>{loadingLabel}</Typography.Description>
          <Skeleton className="h-4 w-2/3 rounded-md" />
          <Skeleton className="h-10 w-full rounded-xl" />
          <Skeleton className="h-4 w-1/2 rounded-md" />
        </View>
      ) : (
        <>
          <Typography.Heading>{title}</Typography.Heading>
          <ScrollView
            contentContainerStyle={INLINE_SCROLL_INSETS.content}
            nestedScrollEnabled
            alwaysBounceVertical={false}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator
            style={{ ...INLINE_SCROLL_INSETS.viewport, maxHeight }}
          >
            <View
              pointerEvents={busy ? 'none' : 'auto'}
              accessibilityElementsHidden={busy}
              importantForAccessibility={busy ? 'no-hide-descendants' : 'auto'}
            >
              {children}
            </View>
          </ScrollView>
          {busy ? <Skeleton className="h-4 w-2/3 rounded-md" /> : null}
          {footer}
        </>
      )}
    </CardContainer>
  );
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
