import { type ReactNode, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUniwind } from 'uniwind';

import { useThemeColor } from '../../utils/use-theme-color';

export type MasterDetailProps = {
  master: ReactNode;
  masterWidth: number;
  children: ReactNode;
  testID?: string;
  masterTestID?: string;
  detailTestID?: string;
};

/** Each pane consumes the top inset once. Nested headers see the remaining safe area. */
export function MasterDetail({
  master,
  masterWidth,
  children,
  testID,
  masterTestID,
  detailTestID,
}: MasterDetailProps) {
  const insets = useSafeAreaInsets();
  const { theme } = useUniwind();
  const [backgroundColor, sidebarColor, sidebarBorderColor] = useThemeColor([
    'background',
    'sidebar',
    'sidebar-border',
  ]);
  const paneInsets = useMemo(() => ({ ...insets, top: 0 }), [insets]);

  return (
    <SafeAreaInsetsContext value={paneInsets}>
      <View className="bg-background flex-1 flex-row" testID={testID}>
        {masterWidth > 0 ? (
          <View
            className="h-full shrink-0"
            style={{
              backgroundColor: theme === 'dark' ? sidebarColor : backgroundColor,
              borderEndColor: sidebarBorderColor,
              borderEndWidth: StyleSheet.hairlineWidth,
              paddingTop: insets.top,
              width: masterWidth,
            }}
            testID={masterTestID}
          >
            {master}
          </View>
        ) : null}

        <View
          className="bg-background min-w-0 flex-1"
          style={{ paddingTop: insets.top }}
          testID={detailTestID}
        >
          {children}
        </View>
      </View>
    </SafeAreaInsetsContext>
  );
}
