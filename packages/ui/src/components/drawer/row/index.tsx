import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Inline } from '../../../layout/content-stack';
import { drawerMetrics } from '../../../layout/drawer-metrics';
import { cn } from '../../../utils/cn';
import { pressSurface } from '../../../utils/press-surface';
export const SIDEBAR_LEADING_SIZE = drawerMetrics.leadingSize;
/** Shared row geometry used by the branch rail as well as ordinary row content. */
export const SIDEBAR_ROW_INSET = 12;
export const SIDEBAR_ROW_GAP = 12;

/** Only grouped rows reserve an icon column; ordinary rows have no leading slot. */
export function DrawerIconSlot({ children }: { children?: ReactNode }) {
  return (
    <View className="shrink-0 items-center" style={{ width: SIDEBAR_LEADING_SIZE }}>
      {children}
    </View>
  );
}

export function DrawerRow({
  children,
  pressed,
  disabled,
  leading,
  flushEnd,
}: {
  children: ReactNode;
  pressed?: boolean;
  disabled?: boolean;
  leading?: ReactNode;
  flushEnd?: boolean;
}) {
  return (
    <View
      className={cn(
        'relative flex-row items-center py-2.5',
        pressed !== undefined && 'w-full',
        disabled && 'opacity-40',
      )}
      style={{
        gap: SIDEBAR_ROW_GAP,
        paddingLeft: SIDEBAR_ROW_INSET,
        paddingRight: flushEnd ? 0 : SIDEBAR_ROW_INSET,
      }}
    >
      {pressed ? (
        <View
          pointerEvents="none"
          className={cn(
            'absolute inset-x-0 inset-y-0.5 bg-sidebar-accent',
            pressSurface.list.itemRadiusClassName,
          )}
        />
      ) : null}
      {leading}
      <Inline gap="compact" size="remaining">
        {children}
      </Inline>
    </View>
  );
}
