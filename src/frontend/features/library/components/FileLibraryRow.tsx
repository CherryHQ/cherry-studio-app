import { type MenuItem, SelectionIndicator, FileCollection } from '@cherrystudio/ui/components';
import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { type AccessibilityActionInfo } from 'react-native';

import { FileEntryIcon } from '@/frontend/components/FileEntryPreview';
import type { ResolvedFile } from '@/shared/contracts/file';

import type { FileLibraryEntry } from '../hooks/useFileEntries';
import type { LibrarySelection } from '../hooks/useFileLibraryItemActions';

const EMPTY_MENU_ITEMS: readonly MenuItem[] = [];

export const FileLibraryRow = memo(function FileLibraryRow({
  getMenuItems,
  isActive = false,
  isEditing,
  isSelected,
  item,
  modifiedDate,
  location,
  menuAccessibilityActions,
  onOpen,
  onToggle,
}: {
  getMenuItems: (selection: LibrarySelection) => readonly MenuItem[];
  isActive?: boolean;
  isEditing: boolean;
  isSelected: boolean;
  item: FileLibraryEntry;
  modifiedDate: string;
  location?: string;
  menuAccessibilityActions?: readonly AccessibilityActionInfo[];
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
  const hasMenu = !isEditing && Boolean(item.libraryFile);
  const menuTargetKey = item.libraryFile ? `file:${item.libraryFile.id}` : undefined;
  const resolveMenuItems = useCallback(
    () =>
      !isEditing && item.libraryFile
        ? getMenuItems({ kind: 'file', file: item.libraryFile })
        : EMPTY_MENU_ITEMS,
    [getMenuItems, isEditing, item.libraryFile],
  );
  const handlePress = useCallback(() => {
    if (isEditing) {
      onToggle(item.entry.id);
    } else if (item.uri) {
      onOpen({ entry: item.entry, uri: item.uri });
    }
  }, [isEditing, item.entry, item.uri, onOpen, onToggle]);

  // Opening and selection retain one press target while drags yield to the
  // result list. Long press opens the row's menu, which also offers selection.
  return (
    <FileCollection.Entry
      active={isActive && !isEditing ? true : undefined}
      getMenuItems={resolveMenuItems}
      hasMenu={hasMenu}
      manageLabel={t('library.manage', { name })}
      manageTestID={item.libraryFile ? `file-library-manage-${item.libraryFile.id}` : undefined}
      menuAccessibilityActions={menuAccessibilityActions}
      menuTargetKey={menuTargetKey}
      accessibilityRole={isEditing ? 'checkbox' : 'button'}
      accessibilityState={
        isEditing ? { checked: isSelected } : isActive ? { selected: true } : undefined
      }
      description={description}
      name={name}
      onPress={handlePress}
      testID={`file-library-entry-${item.entry.id}`}
      preview={<FileEntryIcon item={item} />}
    >
      {isEditing ? <SelectionIndicator recyclingKey={item.entry.id} selected={isSelected} /> : null}
    </FileCollection.Entry>
  );
});
