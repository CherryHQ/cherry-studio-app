import CheckIcon from '@cherrystudio/app-icons/icons/check';
import {
  BottomSheet,
  type BottomSheetSize,
  type BottomSheetSizes,
  SearchField,
  Typography,
} from '@cherrystudio/ui/components';
import { layoutSpacing, ContentStack } from '@cherrystudio/ui/layout';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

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
  const insets = useSafeAreaInsets();
  const [sheetSize, setSheetSize] = useState<BottomSheetSize>('medium');
  const contentContainerStyle = useMemo(
    () => ({ paddingBottom: insets.bottom + layoutSpacing.listBottomPadding }),
    [insets.bottom],
  );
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
        <View className="flex-row items-center gap-2 px-5 pb-2">
          <ContentStack size="remaining">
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
          </ContentStack>
        </View>
        <ScrollView
          contentContainerClassName="gap-1"
          contentContainerStyle={contentContainerStyle}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {providers.map((item) => {
            const isSelected = selectedProviderKey === item.key;
            return (
              <Pressable
                accessibilityLabel={item.provider.name}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                className="min-h-12 flex-row items-center gap-3 px-6 active:opacity-60"
                key={item.key}
                onPress={() => onSelect(item)}
              >
                <ProviderAvatar
                  logoKey={item.provider.logoKey}
                  presetProviderId={item.provider.presetProviderId}
                  providerId={item.provider.id}
                  providerName={item.provider.name}
                  size={32}
                />
                <Typography.Body fit="remaining" numberOfLines={2}>
                  {item.provider.name}
                </Typography.Body>
                {isSelected ? <CheckIcon className="size-5 shrink-0 text-foreground" /> : null}
              </Pressable>
            );
          })}
          {providers.length === 0 ? (
            <View className="items-center justify-center px-6 py-8">
              <Typography.Body align="center" tone="muted">
                {isLoading ? loadingText : emptyText}
              </Typography.Body>
            </View>
          ) : null}
          {children}
        </ScrollView>
      </ContentStack>
    </BottomSheet>
  );
}
