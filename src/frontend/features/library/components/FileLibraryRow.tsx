import {
  ContextMenu,
  FileBrowserRow,
  type MenuItem,
  SelectionIndicator,
  FilePlaceholder,
} from '@cherrystudio/ui/components';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { LoadedFileEntryPreview } from '@/frontend/components/FileEntryPreview';
import type { ResolvedFile } from '@/shared/contracts/file';

import type { FileLibraryEntry } from '../hooks/useFileEntries';

const PREVIEW_SIZE = 40;

// Names stay on one line; rows still grow with the user's text size, so this is only an estimate.
export const FILE_LIBRARY_ROW_ESTIMATED_SIZE = 72;

export const FileLibraryRow = memo(function FileLibraryRow({
  isActive = false,
  isEditing,
  isSelected,
  item,
  modifiedDate,
  location,
  menuItems,
  onOpen,
  onToggle,
}: {
  isActive?: boolean;
  isEditing: boolean;
  isSelected: boolean;
  item: FileLibraryEntry;
  modifiedDate: string;
  location?: string;
  menuItems: readonly MenuItem[];
  onOpen: (file: ResolvedFile) => void;
  onToggle: (fileEntryId: string) => void;
}) {
  const { t } = useTranslation();
  const description = !item.uri
    ? t('filePreview.unavailable')
    : location
      ? t('library.locationAndDate', { location, date: modifiedDate })
      : t('library.modifiedAt', { date: modifiedDate });

  // Opening and selection retain one press target while drags yield to the
  // result list. Long press opens the row's menu, which also offers selection.
  return (
    <ContextMenu items={menuItems}>
      <View
        className={
          isActive && !isEditing ? 'bg-secondary-active -mx-2 rounded-2xl px-2' : undefined
        }
      >
        <FileBrowserRow
          accessibilityLabel={`${item.libraryFile?.name ?? item.entry.filename}, ${description}`}
          accessibilityRole={isEditing ? 'checkbox' : 'button'}
          accessibilityState={
            isEditing ? { checked: isSelected } : isActive ? { selected: true } : undefined
          }
          description={description}
          name={item.libraryFile?.name ?? item.entry.filename}
          onPress={() => {
            if (isEditing) {
              onToggle(item.entry.id);
            } else if (item.uri) {
              onOpen({ entry: item.entry, uri: item.uri });
            }
          }}
          testID={`file-library-entry-${item.entry.id}`}
          preview={
            item.isPreviewLoading ? (
              <FilePlaceholder size={PREVIEW_SIZE} variant="icon" />
            ) : (
              <LoadedFileEntryPreview
                entry={item.entry}
                previewUri={item.previewUri}
                size={PREVIEW_SIZE}
                uri={item.uri}
                variant="icon"
              />
            )
          }
        >
          {isEditing ? (
            <SelectionIndicator recyclingKey={item.entry.id} selected={isSelected} />
          ) : null}
        </FileBrowserRow>
      </View>
    </ContextMenu>
  );
});
