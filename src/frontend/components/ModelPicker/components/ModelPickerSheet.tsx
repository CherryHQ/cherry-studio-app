import { BottomSheet, type BottomSheetSize, SearchField } from '@cherrystudio/ui/components';
import { type ReactNode, useCallback, useState } from 'react';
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
  children(actions: { expand(): void; close(): void }): ReactNode;
}) {
  const [mounted, setMounted] = useState(open);
  const [size, setSize] = useState<BottomSheetSize>('medium');
  if (open && !mounted) setMounted(true);
  const expand = useCallback(() => setSize('full'), []);
  const reset = useCallback(() => {
    setSize('medium');
    onReset();
  }, [onReset]);
  const handleInteractiveClose = useCallback(() => {
    // Interactive dismissal has already settled. Controlled closes wait for onClosed.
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
      onClose={handleInteractiveClose}
      onClosed={() => {
        if (!open) {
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
      {children({ expand, close: requestClose })}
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
      <View className="min-w-0 flex-1">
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
      </View>
      {children}
    </View>
  );
}
