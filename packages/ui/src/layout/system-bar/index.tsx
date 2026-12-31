import { createContext, type PropsWithChildren, use, useCallback, useState } from 'react';
import { type NativeSyntheticEvent, StyleSheet } from 'react-native';

import {
  SystemBarLayoutView,
  type SystemBarRegion,
} from '../../../../../modules/system-integration/systemBar';

const BarContext = createContext<SystemBarRegion | undefined>(undefined);
const SideContext = createContext<SystemBarRegion['side'] | undefined>(undefined);

/** Keep the scene observer outside the stack. Only the rail and adjacent content need its frame. */
export function SystemBarProvider({ children }: PropsWithChildren) {
  const [region, setRegion] = useState<SystemBarRegion>();
  const report = useCallback(({ nativeEvent }: NativeSyntheticEvent<SystemBarRegion>) => {
    setRegion(nativeEvent);
  }, []);

  if (!SystemBarLayoutView) return children;
  return (
    <SideContext value={region?.side}>
      <BarContext value={region}>
        <SystemBarLayoutView
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          onBarLayout={report}
        />
        {children}
      </BarContext>
    </SideContext>
  );
}

export function useSystemBarSide() {
  return use(SideContext);
}

export function useVerticalBarRegion() {
  const region = use(BarContext);
  return region?.side === 'none' ? undefined : region;
}
