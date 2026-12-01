import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import { type MenuItem } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { HeaderChrome, useRouteHeaderLeadingAction } from '@/frontend/appShell/header';
import { useShareFile } from '@/frontend/appShell/sharing';
import { useOpenFileEntry } from '@/frontend/components/FileEntryPreview';

import type { FileViewerSource } from '../fileViewerSource';
import { useSaveFileToLibrary } from '../hooks/useSaveFileToLibrary';

const EMPTY_ITEMS: readonly MenuItem[] = [];

export function FileViewerHeader({
  file,
  items = EMPTY_ITEMS,
}: {
  file: FileViewerSource;
  items?: readonly MenuItem[];
}) {
  const { t } = useTranslation();
  const leadingAction = useRouteHeaderLeadingAction();
  const { openFileEntryWithSystem } = useOpenFileEntry();
  const { isSharing, share } = useShareFile(file.kind === 'managed' ? file : undefined);
  const saveToLibrary = useSaveFileToLibrary(file);

  const menuItems: MenuItem[] = [
    ...(saveToLibrary.canSave
      ? [
          {
            disabled: saveToLibrary.isSaving,
            id: 'save-to-library',
            label: t('sharing.saveToLibrary'),
            onPress: () => void saveToLibrary.save(),
          },
        ]
      : []),
    ...items,
    ...(file.kind === 'managed'
      ? [
          {
            disabled: isSharing,
            id: 'share',
            label: t('fileViewer.share'),
            onPress: () => void share(),
          },
        ]
      : []),
    {
      id: 'open-with',
      label: t('filePreview.openWith'),
      onPress: () => void openFileEntryWithSystem(file),
    },
  ];

  return (
    <HeaderChrome
      leftActions={leadingAction ? [leadingAction] : []}
      rightActions={[
        {
          accessibilityLabel: t('common.more'),
          icon: EllipsisIcon,
          items: menuItems,
          key: 'more',
          nativeIcon: require('@/assets/header-toolbar/ellipsis.png'),
          type: 'menu',
        },
      ]}
      title={file.entry.filename}
      titleAlign="center"
    />
  );
}
