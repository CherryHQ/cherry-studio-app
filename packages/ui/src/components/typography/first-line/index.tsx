import type { ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

/** Keep the leading visual on the first line even when the copy wraps. */
export function FirstLine({ children, role }: { children: ReactNode; role: 'body' | 'caption' }) {
  const { fontScale } = useWindowDimensions();
  const { lineHeight } = useResolveClassNames(role === 'body' ? 'text-base' : 'text-xs');
  const height = Number(lineHeight) || (role === 'body' ? 24 : 18);
  return (
    <View className="shrink-0 items-center justify-center" style={{ height: height * fontScale }}>
      {children}
    </View>
  );
}
