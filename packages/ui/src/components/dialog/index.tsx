import { type ReactNode, useId } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { layoutGaps, type LayoutGap } from '../../layout/content-stack';
import { useNavigationOverlay } from '../portal/overlay-navigation';
import { ModalOverlay } from './modal-overlay';

export type DialogProps = {
  children: ReactNode;
  onOpenChange: (isOpen: boolean) => void;
  open: boolean;
  testID?: string;
  title: string;
};

/** A controlled decision surface; caller-owned actions determine when it closes. */
function DialogRoot({ children, onOpenChange, open, testID, title }: DialogProps) {
  const id = useId();
  useNavigationOverlay(open);

  return (
    <ModalOverlay name={`dialog-${id}`} onOpenChange={onOpenChange} open={open} testID={testID}>
      <ScrollView
        bounces={false}
        contentContainerClassName="p-6"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View className="gap-4">
          <Text accessibilityRole="header" className="font-semibold text-foreground text-lg">
            {title}
          </Text>
          {children}
        </View>
      </ScrollView>
    </ModalOverlay>
  );
}

type BodyProps = {
  children: ReactNode;
  gap?: LayoutGap;
  size?: 'regular' | 'short';
  interactive?: boolean;
  nested?: boolean;
};

/** Bound long material inside a dialog so the primary and cancellation actions remain reachable. */
function Body({ children, gap, size = 'regular', interactive, nested }: BodyProps) {
  return (
    <ScrollView
      className={size === 'short' ? 'max-h-80' : 'max-h-96'}
      contentContainerClassName={gap ? layoutGaps[gap] : undefined}
      keyboardShouldPersistTaps={interactive ? 'handled' : undefined}
      nestedScrollEnabled={nested}
      showsVerticalScrollIndicator={nested ? false : undefined}
    >
      {children}
    </ScrollView>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <View className="gap-2 pt-2">{children}</View>;
}

export const Dialog = Object.assign(DialogRoot, { Body, Actions });
