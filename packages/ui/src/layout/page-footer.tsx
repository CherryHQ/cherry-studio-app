import type { PropsWithChildren } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PageContainer } from './page-container';
import { layoutSpacing } from './spacing';

/** Reading-width actions on an opaque footer. It consumes the bottom inset once. */
export function PageFooter({ children }: PropsWithChildren) {
  const { bottom } = useSafeAreaInsets();

  return (
    <View
      className="bg-background px-4 pt-3"
      style={{ paddingBottom: Math.max(bottom, layoutSpacing.pageGutter) }}
    >
      <PageContainer className="gap-3" gutter="none" maxWidth="reading">
        {children}
      </PageContainer>
    </View>
  );
}
