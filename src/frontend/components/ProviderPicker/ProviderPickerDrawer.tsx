import {
  BottomSheet,
  type BottomSheetSize,
  type BottomSheetSizes,
  SearchField,
  Picker,
} from '@cherrystudio/ui/components';
import { ContentStack, avatarMetrics } from '@cherrystudio/ui/layout';
import { type ReactNode, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { ProviderAvatar } from '@/frontend/components/Avatar';
import type { Provider } from '@/shared/data/types/provider';

const providerPickerSizes = ['medium', 'full'] as const satisfies BottomSheetSizes;

export type ProviderPickerItem = {
  key: string;
  provider: Pick<Provider, 'id' | 'logoKey' | 'name' | 'presetProviderId'>;
};

type ProviderPickerDrawerProps = {
  children?: ReactNode;
  emptyText: string;
  isLoading: boolean;
  loadingText: string;
  onClose: () => void;
  onSearchTextChange: (value: string) => void;
  onSelect: (item: ProviderPickerItem) => void;
  open: boolean;
  providers: readonly ProviderPickerItem[];
  searchPlaceholder: string;
  searchText: string;
  selectedProviderKey: string | null;
  title: string;
};

/** Provider selection follows the model picker's sheet, search and identity-row contract. */
export function ProviderPickerDrawer({
  children,
  emptyText,
  isLoading,
  loadingText,
  onClose,
  onSearchTextChange,
  onSelect,
  open,
  providers,
  searchPlaceholder,
  searchText,
  selectedProviderKey,
  title,
}: ProviderPickerDrawerProps) {
  const { t } = useTranslation();
  const [sheetSize, setSheetSize] = useState<BottomSheetSize>('medium');
  const handleSearchFocus = useCallback(() => setSheetSize('full'), []);
  const resetPicker = useCallback(() => {
    setSheetSize('medium');
    onSearchTextChange('');
  }, [onSearchTextChange]);
  const closePicker = useCallback(() => {
    resetPicker();
    onClose();
  }, [onClose, resetPicker]);

  return (
    <BottomSheet
      avoidKeyboard
      bodyInset="none"
      onClose={closePicker}
      onClosed={resetPicker}
      onSizeChange={setSheetSize}
      open={open}
      presentation="default"
      size={sheetSize}
      sizes={providerPickerSizes}
      testID="provider-picker"
      title={title}
    >
      <ContentStack size="viewport">
        <Picker.Search placement="toolbar">
          <SearchField
            accessibilityLabel={searchPlaceholder}
            clearAccessibilityLabel={t('common.clear')}
            onChangeText={onSearchTextChange}
            onClear={() => onSearchTextChange('')}
            onFocus={handleSearchFocus}
            onSubmitEditing={Keyboard.dismiss}
            placeholder={searchPlaceholder}
            testID="provider-picker-search"
            value={searchText}
            variant="subtle"
          />
        </Picker.Search>
        <Picker.InsetList>
          {providers.map((item) => {
            const isSelected = selectedProviderKey === item.key;
            return (
              <Picker.Choice
                icon={
                  <ProviderAvatar
                    logoKey={item.provider.logoKey}
                    presetProviderId={item.provider.presetProviderId}
                    providerId={item.provider.id}
                    providerName={item.provider.name}
                    size={avatarMetrics.directory}
                  />
                }
                label={item.provider.name}
                selected={isSelected}
                key={item.key}
                onPress={() => onSelect(item)}
              />
            );
          })}
          {providers.length === 0 ? (
            <Picker.Notice>{isLoading ? loadingText : emptyText}</Picker.Notice>
          ) : null}
          {children}
        </Picker.InsetList>
      </ContentStack>
    </BottomSheet>
  );
}
