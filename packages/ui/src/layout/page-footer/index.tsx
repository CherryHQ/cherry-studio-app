import type { PropsWithChildren } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PageContainer } from '../page-container';
import { layoutSpacing } from '../spacing';

/** Reading-width actions, or a full-width divided footer. Both consume the bottom inset once. */
export function PageFooter({ children, divided }: PropsWithChildren<{ divided?: boolean }>) {
  const { bottom } = useSafeAreaInsets();

  return (
    <View
      className={divided ? 'border-t border-border-subtle px-4 pt-3' : 'bg-background px-4 pt-3'}
      style={{ paddingBottom: Math.max(bottom, layoutSpacing.pageGutter) }}
    >
      {divided ? (
        children
      ) : (
        <PageContainer className="gap-3" gutter="none" maxWidth="reading">
          {children}
        </PageContainer>
      )}
    </View>
  );
}
