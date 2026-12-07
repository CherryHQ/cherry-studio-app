import { Dialog as HeroDialog } from 'heroui-native/dialog';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';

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
export function Dialog({ children, onOpenChange, open, testID, title }: DialogProps) {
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
