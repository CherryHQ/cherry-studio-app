import { BottomSheet, Picker, useSearchablePickerSheet } from '@cherrystudio/ui/components';
import { ContentStack, avatarMetrics } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';
import { Keyboard } from 'react-native';

import { ProviderAvatar } from '@/frontend/components/Avatar';
import { SearchRow } from '@/frontend/components/InlineSearch/SearchRow';
import type { Provider } from '@/shared/data/types/provider';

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
  const sheet = useSearchablePickerSheet({
    open,
    title,
    testID: 'provider-picker',
    onClose,
    onReset: () => onSearchTextChange(''),
    children: ({ expand }) => (
      <ContentStack size="viewport">
        <SearchRow
          onChangeText={onSearchTextChange}
          onFocus={expand}
          onSubmit={Keyboard.dismiss}
          placeholder={searchPlaceholder}
          placement="toolbar"
          testID="provider-picker-search"
          value={searchText}
          variant="subtle"
        />
        <Picker.InsetList>
          {providers.map((item) => {
            const isSelected = selectedProviderKey === item.key;
            return (
              <Picker.Choice
                disabled={isLoading && !isSelected}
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
          {providers.length === 0 && (isLoading || emptyText) ? (
            <Picker.Notice>{isLoading ? loadingText : emptyText}</Picker.Notice>
          ) : null}
          {children}
        </Picker.InsetList>
      </ContentStack>
    ),
  });
  return sheet ? <BottomSheet {...sheet} /> : null;
}
