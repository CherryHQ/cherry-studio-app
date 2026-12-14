import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import { Typography } from '@cherrystudio/ui/components';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import {
  HeaderChrome,
  type HeaderToolbarAction,
  useRouteHeaderLeadingAction,
} from '@/frontend/appShell/header';

/** Overview chrome: back, the board's name and size, and board-level actions. */
export function PaintingOverviewChrome({
  nodeCount,
  onBack,
  onDelete,
  onImportPhoto,
  onNewImage,
  onRename,
  onShare,
  isSharing,
  onSelectImages,
  title,
}: {
  nodeCount: number;
  onBack: () => void;
  onDelete: () => void;
  onImportPhoto?: () => void;
  onNewImage?: () => void;
  onRename: () => void;
  onShare?: () => void;
  isSharing?: boolean;
  onSelectImages?: () => void;
  title: string;
}) {
  const { t } = useTranslation();
  const leadingAction = useRouteHeaderLeadingAction(onBack);
  const leftActions = useMemo(() => (leadingAction ? [leadingAction] : []), [leadingAction]);
  const rightActions = useMemo<HeaderToolbarAction[]>(
    () => [
      ...(onNewImage || onImportPhoto
        ? [
            {
              accessibilityLabel: t('painting.board.addNode'),
              icon: PlusIcon,
              items: [
                ...(onNewImage
                  ? [
                      {
                        id: 'new-image',
                        label: t('painting.board.newImage'),
                        onPress: onNewImage,
                      },
                    ]
                  : []),
                ...(onImportPhoto
                  ? [
                      {
                        id: 'import-photo',
                        label: t('painting.board.importPhoto'),
                        onPress: onImportPhoto,
                      },
                    ]
                  : []),
              ],
              key: 'add-node',
              nativeIcon: require('@/assets/header-toolbar/plus.png'),
              type: 'menu' as const,
            },
          ]
        : []),
      {
        accessibilityLabel: t('painting.board.more'),
        icon: EllipsisIcon,
        items: [
          {
            id: 'share',
            label: t('common.share'),
            disabled: isSharing || !onShare,
            onPress: () => onShare?.(),
          },
          ...(onSelectImages
            ? [
                {
                  id: 'select-images',
                  label: t('sharing.selectImages'),
                  disabled: isSharing,
                  onPress: onSelectImages,
                },
              ]
            : []),
          { id: 'rename', label: t('painting.board.rename'), onPress: onRename },
          {
            destructive: true,
            id: 'delete',
            label: t('painting.board.delete'),
            onPress: onDelete,
          },
        ],
        key: 'more',
        nativeIcon: require('@/assets/header-toolbar/ellipsis.png'),
        type: 'menu',
      },
    ],
    [isSharing, onDelete, onImportPhoto, onNewImage, onRename, onShare, onSelectImages, t],
  );

  return (
    <HeaderChrome
      leftActions={leftActions}
      rightActions={rightActions}
      titleElement={
        <View accessibilityRole="header" accessible className="max-w-56 items-center">
          <Typography.Body emphasis="strong" numberOfLines={1}>
            {title}
          </Typography.Body>
          <Typography.Caption>
            {t('painting.board.nodeCount', { count: nodeCount })}
          </Typography.Caption>
        </View>
      }
    />
  );
}
