import { Dialog as HeroDialog } from 'heroui-native/dialog';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';

import { layoutGaps, type LayoutGap } from '../../layout/content-stack';
import { useNavigationOverlay } from '../portal/overlay-navigation';
import { usePortalBackgroundIsolation } from '../portal/portal-accessibility';

export type DialogProps = {
  children: ReactNode;
  onOpenChange: (isOpen: boolean) => void;
  open: boolean;
  testID?: string;
  title: string;
};

/** A controlled decision surface; caller-owned actions determine when it closes. */
function DialogRoot({ children, onOpenChange, open, testID, title }: DialogProps) {
  usePortalBackgroundIsolation(open);
  useNavigationOverlay(open);

  return (
    <HeroDialog isOpen={open} onOpenChange={onOpenChange} testID={testID}>
      <HeroDialog.Portal unstable_accessibilityContainerViewIsModal>
        <HeroDialog.Overlay className="bg-scrim" isCloseOnPress={false} />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          className="flex-1 justify-center"
          pointerEvents="box-none"
        >
          <HeroDialog.Content
            className="max-h-full w-full max-w-sm self-center border border-border-subtle bg-popover p-0"
            isSwipeable={false}
          >
            <ScrollView
              bounces={false}
              contentContainerClassName="p-6"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View className="gap-4">
                <HeroDialog.Title className="font-semibold text-foreground text-lg">
                  {title}
                </HeroDialog.Title>
                {children}
              </View>
            </ScrollView>
          </HeroDialog.Content>
        </KeyboardAvoidingView>
      </HeroDialog.Portal>
    </HeroDialog>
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
  return <View className="gap-2 pt-4">{children}</View>;
}
export const Dialog = Object.assign(DialogRoot, { Body, Actions });
