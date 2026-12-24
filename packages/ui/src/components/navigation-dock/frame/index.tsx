import { type ReactNode, useMemo } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { withUniwind } from 'uniwind';

import { ContentStack, Inline } from '../../../layout/content-stack';
import { dockMetrics } from '../../../layout/dock-metrics';
import { BottomSheetBoundsProvider } from '../../bottom-sheet';

const RootGestureView = withUniwind(GestureHandlerRootView);
type Children = { children: ReactNode };

function Root({ children }: Children) {
  return <RootGestureView className="flex-1">{children}</RootGestureView>;
}

/** The left rail consumes the leading inset. Sheets also clear the visible middle column. */
function Frame({
  children,
  rail,
  middleColumnWidth,
}: Children & { rail?: ReactNode; middleColumnWidth: number }) {
  const outer = useSafeAreaInsets();
  const wide = rail != null;
  const insets = useMemo(() => ({ ...outer, left: wide ? 0 : outer.left }), [outer, wide]);
  const sheetLeft = wide
    ? outer.left + dockMetrics.WIDE_RAIL_WIDTH + middleColumnWidth
    : outer.left;
  return (
    <Inline size="fill" align="stretch">
      {rail}
      <ContentStack size="remaining">
        <SafeAreaInsetsContext value={insets}>
          <BottomSheetBoundsProvider insetLeft={sheetLeft} insetRight={outer.right}>
            {children}
          </BottomSheetBoundsProvider>
        </SafeAreaInsetsContext>
      </ContentStack>
    </Inline>
  );
}

export const NavigationFrame = Object.assign(Frame, { Root });
