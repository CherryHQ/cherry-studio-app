import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import PresentationIcon from '@cherrystudio/app-icons/icons/presentation';
import { ActionMenu, type MenuItem, Surface } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSaveImageToPhotos } from '@/frontend/appShell/fileExport';
import {
  HeaderChrome,
  type HeaderToolbarAction,
  useRouteHeaderLeadingAction,
} from '@/frontend/appShell/header';
import { usePaneChrome } from '@/frontend/appShell/layout';
import { useShareFile, useShareFiles } from '@/frontend/appShell/sharing';
import { useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';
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
  const insets = useSafeAreaInsets();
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

  if (immersive) {
    const backAccessibilityLabel =
      leadingAction?.type === 'icon' ? leadingAction.accessibilityLabel : t('common.back');
    const handleBack = leadingAction?.type === 'icon' ? leadingAction.onPress : onBack;

    return (
      <View
        className="absolute right-0 left-0 flex-row items-center justify-between gap-2 px-4"
        pointerEvents="box-none"
        style={{ top: (isInPane ? 0 : insets.top) + 8 }}
        testID="painting-focus-immersive-chrome"
      >
        <Inline gap="compact" size="remaining" pointerEvents="box-none">
          <Surface interactive shape="circle" tone="chrome">
            <Pressable
              accessibilityLabel={backAccessibilityLabel}
              accessibilityRole="button"
              className="size-11 items-center justify-center active:opacity-70"
              onPress={handleBack}
              testID="painting-focus-back"
            >
              <ArrowLeftIcon className="size-4.5 text-foreground" />
            </Pressable>
          </Surface>
          <View className="max-w-56 shrink items-start" pointerEvents="box-none">
            <Surface interactive shape="pill" tone="chrome">
              <Pressable
                accessibilityLabel={t('painting.focus.openBoard', { title: boardTitle })}
                accessibilityRole="button"
                className="h-11 max-w-full flex-row items-center gap-1.5 px-3.5 active:opacity-70"
                disabled={!onOpenOverview}
                onPress={onOpenOverview}
                testID="painting-focus-board-pill"
              >
                <PresentationIcon className="size-4 shrink-0 text-foreground" />
                <Text
                  className="min-w-0 shrink font-semibold text-foreground text-sm"
                  numberOfLines={1}
                >
                  {boardTitle}
                </Text>
              </Pressable>
            </Surface>
          </View>
        </Inline>
        {menuItems.length > 0 ? (
          <Surface interactive shape="circle" tone="chrome">
            <ActionMenu items={menuItems}>
              <View
                accessibilityLabel={t('painting.focus.more')}
                accessibilityRole="button"
                className="size-11 items-center justify-center"
                testID="painting-focus-more"
              >
                <EllipsisIcon className="size-4.5 text-foreground" />
              </View>
            </ActionMenu>
          </Surface>
        ) : null}
      </View>
    );
  }

  return (
    <HeaderChrome
      leftActions={leftActions}
      rightActions={rightActions}
      titleAlign="left"
      titleElement={
        <View className="max-w-56 items-start">
          <Pressable
            accessibilityLabel={t('painting.focus.openBoard', { title: boardTitle })}
            accessibilityRole="button"
            className={
              isLiquidGlassAvailable
                ? 'min-h-10 max-w-full flex-row items-center gap-1.5 rounded-full px-3 py-1 active:opacity-70'
                : 'max-w-full flex-row items-center gap-1.5 rounded-full bg-card/95 px-3.5 py-2 active:opacity-70'
            }
            disabled={!onOpenOverview}
            onPress={onOpenOverview}
          >
            <PresentationIcon className="size-4 shrink-0 text-card-foreground" />
            <Text
              className="min-w-0 shrink font-semibold text-card-foreground text-sm"
              numberOfLines={1}
            >
              {boardTitle}
            </Text>
          </Pressable>
        </View>
      }
    />
  );
}
