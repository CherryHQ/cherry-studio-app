import { ProgressiveBlur } from '@cherrystudio/ui/components';
import { View } from 'react-native';

import type { SidebarFadeProps } from './SidebarFade.types';

/**
 * Progressive blur over the sidebar's scroller: rows genuinely blur as they
 * approach the edge, rather than only losing opacity. Dissolving them into the
 * sidebar surface is `ScrollShadow`'s job, one layer below.
 */
export function SidebarFade({ edge, size }: SidebarFadeProps) {
  return (
    <View pointerEvents="none" style={{ height: size }}>
      <ProgressiveBlur edge={edge} />
    </View>
  );
}
