import { type MenuItem, SelectionIndicator, FileCollection } from '@cherrystudio/ui/components';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { FileEntryIcon } from '@/frontend/components/FileEntryPreview';
import type { ResolvedFile } from '@/shared/contracts/file';

import type { FileLibraryEntry } from '../hooks/useFileEntries';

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
  const name = item.libraryFile?.name ?? item.entry.filename;
  const description = !item.uri
    ? t('filePreview.unavailable')
    : location
      ? t('library.locationAndDate', { location, date: modifiedDate })
      : t('library.modifiedAt', { date: modifiedDate });

  // Opening and selection retain one press target while drags yield to the
  // result list. Long press opens the row's menu, which also offers selection.
  return (
    <FileCollection.Entry
      active={isActive && !isEditing}
      menuItems={menuItems}
      manageLabel={t('library.manage', { name })}
      manageTestID={item.libraryFile ? `file-library-manage-${item.libraryFile.id}` : undefined}
      accessibilityRole={isEditing ? 'checkbox' : 'button'}
      accessibilityState={
        isEditing ? { checked: isSelected } : isActive ? { selected: true } : undefined
      }
      description={description}
      name={name}
      onPress={() => {
        if (isEditing) {
          onToggle(item.entry.id);
        } else if (item.uri) {
          onOpen({ entry: item.entry, uri: item.uri });
        }
      }}
      testID={`file-library-entry-${item.entry.id}`}
      preview={<FileEntryIcon item={item} />}
    >
      {isEditing ? <SelectionIndicator recyclingKey={item.entry.id} selected={isSelected} /> : null}
    </FileCollection.Entry>
  );
});
