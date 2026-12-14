import FolderIcon from '@cherrystudio/app-icons/icons/folder';
import { type MenuItem, Glyph, FileCollection } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { FileFolder } from '@/shared/data/types/fileLibrary';

/** Tapping a folder enters it; its actions live in the same menu as long press. */
export function FileLibraryFolderItem({
  disabled,
  folder,
  menuItems,
  modifiedDate,
  onOpen,
}: {
  disabled?: boolean;
  folder: FileFolder;
  menuItems: readonly MenuItem[];
  modifiedDate: string;
  onOpen: (folderId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <FileCollection.Entry
      menuItems={menuItems}
      manageLabel={t('library.manage', { name: folder.name })}
      manageTestID={`file-library-manage-${folder.id}`}
      accessibilityLabel={folder.name}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      description={t('library.modifiedAt', { date: modifiedDate })}
      name={folder.name}
      onPress={() => onOpen(folder.id)}
      disabled={disabled}
      testID={`file-library-folder-${folder.id}`}
      preview={<Glyph icon={FolderIcon} size="preview" tone="muted" />}
    />
  );
}
