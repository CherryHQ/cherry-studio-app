import { BottomSheet, type BottomSheetSize, SearchField } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { type ReactNode, useCallback, useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, View } from 'react-native';

const sizes = ['medium', 'full'] as const;

export function ModelPickerSheet({
  open,
  title,
  onClose: requestClose,
  onReset,
  headerAction,
  footer,
  children,
}: {
  open: boolean;
  title: string;
  onClose(): void;
  onReset(): void;
  headerAction?: ReactNode;
  footer?: ReactNode;
  children(actions: { expand(): void; close(): void; closeForNavigation(): void }): ReactNode;
}) {
  const [mounted, setMounted] = useState(open);
  const [size, setSize] = useState<BottomSheetSize>('medium');
  const [previousOpen, setPreviousOpen] = useState(open);
  const [pendingReset, setPendingReset] = useState(false);
  const [reopenResetCount, setReopenResetCount] = useState(0);
  if (open && !mounted) setMounted(true);
  if (previousOpen !== open) {
    setPreviousOpen(open);
    if (open) {
      if (pendingReset) {
        setPendingReset(false);
        setSize('medium');
        setReopenResetCount((count) => count + 1);
      }
    } else if (mounted) {
      setPendingReset(true);
    }
  }
  useLayoutEffect(() => {
    if (reopenResetCount > 0) onReset();
  }, [onReset, reopenResetCount]);
  const expand = useCallback(() => setSize('full'), []);
  const reset = useCallback(() => {
    setSize('medium');
    onReset();
  }, [onReset]);
  const handleImmediateClose = useCallback(() => {
    // Interactive dismissal has already settled; navigation closes unmount before pushing a route.
    setPendingReset(false);
    Keyboard.dismiss();
    reset();
    setMounted(false);
    requestClose();
  }, [requestClose, reset]);
  if (!mounted) return null;
  return (
    <BottomSheet
      avoidKeyboard
      bodyInset="none"
      footer={footer}
      headerAction={headerAction}
      onClose={handleImmediateClose}
      onClosed={() => {
        if (!open) {
          setPendingReset(false);
          reset();
          setMounted(false);
        }
      }}
      onSizeChange={setSize}
      open={open}
      presentation="default"
      size={size}
      sizes={sizes}
      testID="model-picker"
      title={title}
    >
      {children({ expand, close: requestClose, closeForNavigation: handleImmediateClose })}
    </BottomSheet>
  );
}

export function ModelPickerSearch({
  value,
  onChange,
  onFocus,
  children,
}: {
  value: string;
  onChange(value: string): void;
  onFocus(): void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <View className="flex-row items-center gap-2 px-5 pb-2">
      <ContentStack size="remaining">
        <SearchField
          accessibilityLabel={t('modelPicker.searchPlaceholder')}
          clearAccessibilityLabel={t('common.clear')}
          onChangeText={onChange}
          onClear={() => onChange('')}
          onFocus={onFocus}
          onSubmitEditing={Keyboard.dismiss}
          placeholder={t('modelPicker.searchPlaceholder')}
          testID="model-picker-search"
          value={value}
          variant="subtle"
        />
      </ContentStack>
      {children}
    </View>
  );
}
