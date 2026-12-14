import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import { MediaToolbar, type MenuItem } from '@cherrystudio/ui/components';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useSaveImageToPhotos } from '@/frontend/appShell/fileExport';
import {
  HeaderChrome,
  type HeaderToolbarAction,
  useRouteHeaderLeadingAction,
} from '@/frontend/appShell/header';
import { usePaneChrome } from '@/frontend/appShell/layout';
import { useShareFile, useShareFiles } from '@/frontend/appShell/sharing';
import { useResolvedFile } from '@/frontend/components/FileEntryPreview';
import type { FileEntryId } from '@/shared/data/types/file';
import { isSvgMediaType } from '@/shared/utils/imageFileTypes';

import type { PaintingBoardImage } from '../hooks/usePaintingBoard';

/**
 * Focus chrome: back returns to wherever the board was opened from, the board
 * pill opens the overview, and the focused image's actions share one menu
 * on the right.
 */
export function PaintingFocusChrome({
  boardTitle,
  image,
  immersive = false,
  onBack,
  onDelete,
  onOpenOverview,
  onShowInfo,
  onUpscale,
  groupFileEntryIds,
  onSelectImages,
}: {
  boardTitle: string;
  image: PaintingBoardImage | undefined;
  immersive?: boolean;
  onBack: () => void;
  onDelete?: () => void;
  onOpenOverview?: () => void;
  onShowInfo?: () => void;
  onUpscale?: () => void;
  groupFileEntryIds?: readonly string[];
  onSelectImages?: () => void;
}) {
  const { t } = useTranslation();
  const isInPane = usePaneChrome() !== null;
  const leadingAction = useRouteHeaderLeadingAction(onBack);
  const file = useResolvedFile(image?.fileEntryId as FileEntryId | undefined);
  const { isSharing, share } = useShareFile(file.data);
  const { share: shareGroup, isSharing: isSharingGroup } = useShareFiles();
  const save = useSaveImageToPhotos({ uri: image?.uri ?? '' });

  const menuItems = useMemo<MenuItem[]>(() => {
    const items: MenuItem[] = [];
    if (image) {
      if (!isSvgMediaType(image.mediaType)) {
        items.push({
          id: 'save',
          label: t('painting.focus.save'),
          onPress: () => void save(),
        });
      }
      items.push({
        disabled: !file.data || isSharing,
        id: 'share',
        label: t('painting.focus.share'),
        onPress: () => void share(),
      });
      if (groupFileEntryIds && groupFileEntryIds.length > 1)
        items.push({
          id: 'share-group',
          label: t('sharing.imageGroup'),
          disabled: isSharing || isSharingGroup,
          onPress: () => void shareGroup(groupFileEntryIds),
        });
    }
    if (onUpscale) {
      items.push({
        id: 'upscale',
        label: t('painting.focus.upscale'),
        onPress: onUpscale,
      });
    }
    if (onSelectImages)
      items.push({
        id: 'select-images',
        label: t('sharing.selectImages'),
        disabled: isSharing || isSharingGroup,
        onPress: onSelectImages,
      });
    if (onShowInfo) {
      items.push({
        id: 'info',
        label: t('painting.focus.info.title'),
        onPress: onShowInfo,
      });
    }

    if (onDelete) {
      items.push({
        destructive: true,
        id: 'delete',
        label: t('painting.focus.delete'),
        onPress: onDelete,
      });
    }
    return items;
  }, [
    file.data,
    shareGroup,
    isSharingGroup,
    groupFileEntryIds,
    image,
    isSharing,
    onDelete,
    onSelectImages,
    onShowInfo,
    onUpscale,
    save,
    share,
    t,
  ]);

  const rightActions = useMemo<HeaderToolbarAction[]>(() => {
    const actions: HeaderToolbarAction[] = [];
    if (menuItems.length > 0) {
      actions.push({
        accessibilityLabel: t('painting.focus.more'),
        icon: EllipsisIcon,
        items: menuItems,
        key: 'more',
        nativeIcon: require('@/assets/header-toolbar/ellipsis.png'),
        type: 'menu',
      });
    }
    return actions;
  }, [menuItems, t]);
  const leftActions = useMemo(() => (leadingAction ? [leadingAction] : []), [leadingAction]);

  const destination = {
    title: boardTitle,
    accessibilityLabel: t('painting.focus.openBoard', { title: boardTitle }),
    onPress: onOpenOverview,
  };
  if (immersive) {
    const back = leadingAction?.type === 'icon' ? leadingAction : undefined;
    return (
      <MediaToolbar
        inPane={isInPane}
        back={{
          label: back?.accessibilityLabel ?? t('common.back'),
          onPress: back?.onPress ?? onBack,
          testID: 'painting-focus-back',
        }}
        destination={{ ...destination, testID: 'painting-focus-board-pill' }}
        items={menuItems}
        menuLabel={t('painting.focus.more')}
        menuTestID="painting-focus-more"
        testID="painting-focus-immersive-chrome"
      />
    );
  }

  return (
    <HeaderChrome
      leftActions={leftActions}
      rightActions={rightActions}
      titleAlign="left"
      titleElement={<MediaToolbar.Title {...destination} />}
    />
  );
}
