import { StyleSheet } from 'react-native';

import {
  ACTIVE_LIQUID_BACKDROP_ID,
  LiquidBackdropHostView,
  liquidMaterialCapabilities,
} from '../../../../../../modules/liquid-material';
import type { PortalBackdropFrameProps } from './portal-backdrop-frame.types';

/**
 * Root Android GPU backdrop recorder wrapping app content under `Portal.Provider`.
 *
 * Sibling `PortalHost` overlays and separate `OverKeyboardView` windows sample this host via
 * `ACTIVE_LIQUID_BACKDROP_ID` so floating menus and dialogs render GPU Liquid Glass on every screen
 * without wrapping individual routes in `ProgressiveBlur.Scope`. When no overlay consumer is
 * mounted, the host draws straight through with zero recording overhead.
 */
export function PortalBackdropFrame({ children }: PortalBackdropFrameProps) {
  if (LiquidBackdropHostView !== null && liquidMaterialCapabilities.supportsAndroidGpuMaterial) {
    const NativeHost = LiquidBackdropHostView;
    return (
      <NativeHost backdropId={ACTIVE_LIQUID_BACKDROP_ID} style={styles.host}>
        {children}
      </NativeHost>
    );
  }

  return <>{children}</>;
}

const styles = StyleSheet.create({
  host: { flex: 1 },
});
