import {
  BottomSheet,
  type SearchablePickerSheetProps,
  SearchField,
  Picker,
  useSearchablePickerSheet,
} from '@cherrystudio/ui/components';
import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

export function ModelPickerSheet(props: Omit<SearchablePickerSheetProps, 'testID'>) {
  const sheet = useSearchablePickerSheet({ ...props, testID: 'model-picker' });
  return sheet ? <BottomSheet {...sheet} /> : null;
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
    <Picker.Search placement="toolbar" trailing={children}>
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
    </Picker.Search>
  );
}
