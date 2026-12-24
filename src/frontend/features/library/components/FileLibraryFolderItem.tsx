import FolderIcon from '@cherrystudio/app-icons/icons/folder';
import { type MenuItem, Glyph, FileCollection } from '@cherrystudio/ui/components';
import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { type AccessibilityActionInfo } from 'react-native';

import type { FileFolder } from '@/shared/data/types/fileLibrary';

import type { LibrarySelection } from '../hooks/useFileLibraryItemActions';

const EMPTY_MENU_ITEMS: readonly MenuItem[] = [];

/** Tapping a folder enters it; its actions live in the same menu as long press. */
export const FileLibraryFolderItem = memo(function FileLibraryFolderItem({
  disabled,
  folder,
  getMenuItems,
  menuAccessibilityActions,
  modifiedDate,
  onOpen,
}: {
  disabled?: boolean;
  folder: FileFolder;
  getMenuItems: (selection: LibrarySelection) => readonly MenuItem[];
  menuAccessibilityActions?: readonly AccessibilityActionInfo[];
  modifiedDate: string;
  onOpen: (folderId: string) => void;
}) {
  const { t } = useTranslation();
  const hasMenu = !disabled;
  const resolveMenuItems = useCallback(
    () => (disabled ? EMPTY_MENU_ITEMS : getMenuItems({ kind: 'folder', folder })),
    [disabled, folder, getMenuItems],
  );
  const handlePress = useCallback(() => onOpen(folder.id), [folder.id, onOpen]);

  return (
    <FileCollection.Entry
      getMenuItems={resolveMenuItems}
      hasMenu={hasMenu}
      manageLabel={t('library.manage', { name: folder.name })}
      manageTestID={`file-library-manage-${folder.id}`}
      menuAccessibilityActions={menuAccessibilityActions}
      menuTargetKey={`folder:${folder.id}`}
      accessibilityLabel={folder.name}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      description={t('library.modifiedAt', { date: modifiedDate })}
      name={folder.name}
      onPress={handlePress}
      disabled={disabled}
      testID={`file-library-folder-${folder.id}`}
      preview={<Glyph icon={FolderIcon} size="preview" tone="muted" />}
    />
  );
});
