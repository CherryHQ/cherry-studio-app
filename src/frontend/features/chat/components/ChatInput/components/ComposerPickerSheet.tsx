import CheckIcon from '@cherrystudio/app-icons/icons/check';
import {
  BottomSheet,
  type BottomSheetProps,
  Spinner,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useFocusEffect } from 'expo-router';
import { createContext, type ReactNode, use, useCallback, useRef } from 'react';
import { type AccessibilityState, Pressable, ScrollView, type ViewInstance } from 'react-native';

const InitialFocusContext = createContext<BottomSheetProps['initialFocusRef']>(undefined);

type ComposerPickerSheetProps = Pick<
  BottomSheetProps,
  | 'active'
  | 'children'
  | 'footer'
  | 'onClose'
  | 'onClosed'
  | 'open'
  | 'returnFocusRef'
  | 'testID'
  | 'title'
> & {
  size?: 'full';
};

export function ComposerPickerSheet({
  children,
  onClose,
  size,
  ...sheet
}: ComposerPickerSheetProps) {
  const initialFocusRef = useRef<ViewInstance>(null);
  useFocusEffect(useCallback(() => onClose, [onClose]));

  return (
    <BottomSheet
      {...sheet}
      {...(size ? { size } : { sizes: ['large', 'full'] as const })}
      initialFocusRef={initialFocusRef}
      onClose={onClose}
      presentation="overlay"
    >
      <ScrollView
        className="min-h-0 flex-1"
        contentContainerClassName="gap-1 px-5 py-2"
        keyboardDismissMode="none"
        keyboardShouldPersistTaps="always"
      >
        <InitialFocusContext value={initialFocusRef}>{children}</InitialFocusContext>
      </ScrollView>
    </BottomSheet>
  );
}

export function PickerOptionRow({
  accessibilityLabel,
  accessibilityState,
  description,
  icon,
  index,
  numberOfLines,
  onPress,
  testID,
}: {
  accessibilityLabel: string;
  accessibilityState: Pick<AccessibilityState, 'busy' | 'disabled' | 'selected'>;
  description?: string;
  icon: ReactNode;
  index: number;
  numberOfLines?: number;
  onPress: () => void;
  testID: string;
}) {
  const initialFocusRef = use(InitialFocusContext);
  return (
    <Pressable
      accessibilityHint={description}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={accessibilityState}
      className="min-h-14 flex-row items-center gap-3 rounded-xl px-3 py-2 active:bg-secondary-active disabled:opacity-50"
      disabled={accessibilityState.disabled}
      onPress={onPress}
      ref={index === 0 ? initialFocusRef : undefined}
      testID={testID}
    >
      {icon}
      <ContentStack gap="detail" size="remaining">
        <Typography.Body numberOfLines={numberOfLines}>{accessibilityLabel}</Typography.Body>
        {description ? <Typography.Caption>{description}</Typography.Caption> : null}
      </ContentStack>
      {accessibilityState.selected ? <CheckIcon className="size-5 text-primary" /> : null}
      {accessibilityState.busy ? <Spinner size="sm" /> : null}
    </Pressable>
  );
}
