import CircleUserRoundIcon from '@cherrystudio/app-icons/icons/circle-user-round';
import SearchIcon from '@cherrystudio/app-icons/icons/search';
import SettingsIcon from '@cherrystudio/app-icons/icons/settings';
import SquarePenIcon from '@cherrystudio/app-icons/icons/square-pen';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { drawerMetrics, resolveSidebarHeaderTop } from '../../layout/drawer-metrics';
import { resolveSidebarOverlayWidth } from '../../layout/sidebar-column';
import { windowRegionWidths } from '../../layout/window-class';
import {
  ConversationPhoto,
  type ConversationPhotoSource,
} from '../../materials/conversation-photo';
import { AvatarTrigger } from '../avatar/avatar-trigger';
import { BackgroundPreview, PreviewCanvas } from '../background-preview';
import { Button } from '../button';
import { DrawerHeader } from '../drawer/frame';
import { DrawerPressable } from '../drawer/pressable';
import { DrawerRow } from '../drawer/row';
import {
  DrawerCaption,
  DrawerGlyph,
  DrawerHeading,
  DrawerLabel,
  DrawerMode,
} from '../drawer/section';
import { DrawerTitle } from '../drawer/title';
import { useDockMetrics } from '../drawer/use-dock-metrics';
import { Surface } from '../surface';

export type SidebarPreviewProps = {
  labels: {
    light: string;
    dark: string;
    brand: string;
    sessions: string;
    newChat: string;
    rows: readonly string[];
    move: string;
    done: string;
  };
  /** Omit the width for the full-height overlay drawer on compact windows. */
  columnWidth?: number;
  headerHeight: number;
  photo?: ConversationPhotoSource;
  disabled?: boolean;
  onPositionChange?: (x: number, y: number) => void;
  onError: () => void;
};

export function SidebarPreview(props: SidebarPreviewProps) {
  const { width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const frameWidth =
    props.columnWidth === undefined
      ? resolveSidebarOverlayWidth(width, right)
      : left + (props.columnWidth || windowRegionWidths.sidebar);
  return (
    <BackgroundPreview<'light' | 'dark'>
      scenes={[
        { key: 'light', testID: 'sidebar-background-preview-light' },
        { key: 'dark', testID: 'sidebar-background-preview-dark' },
      ]}
      labels={props.labels}
      frameWidth={frameWidth}
      disabled={props.disabled}
      themeFor={(theme) => theme}
    >
      {(_, close) => <SidebarSample {...props} close={close} />}
    </BackgroundPreview>
  );
}

function SidebarSample({
  labels,
  photo,
  columnWidth,
  headerHeight,
  onPositionChange,
  onError,
  close,
}: SidebarPreviewProps & { close?: () => void }) {
  const { top, left } = useSafeAreaInsets();
  const { bottomPadding, insetStart, insetEnd } = useDockMetrics();
  const compact = columnWidth === undefined;
  const headerInset =
    resolveSidebarHeaderTop(top, headerHeight) +
    drawerMetrics.headerRowHeight +
    drawerMetrics.headerGapY;
  return (
    <PreviewCanvas
      className="bg-background dark:bg-sidebar"
      expanded={Boolean(close)}
      background={
        photo ? (
          <ConversationPhoto
            scene="sidebar"
            photo={photo}
            moveLabel={labels.move}
            onPositionChange={close ? onPositionChange : undefined}
            onError={onError}
          />
        ) : null
      }
    >
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="absolute inset-0"
        style={{ paddingTop: headerInset, paddingLeft: left }}
      >
        <DrawerHeading>
          <DrawerMode
            disabled
            label={labels.sessions}
            items={[]}
            accessibilityLabel={labels.sessions}
          />
        </DrawerHeading>
        <View className="gap-1 px-2">
          {labels.rows.map((row, index) => (
            <View key={row} className={index === 0 ? 'rounded-xl bg-secondary/70' : undefined}>
              <DrawerRow>
                <DrawerLabel selected={index === 0}>{row}</DrawerLabel>
              </DrawerRow>
            </View>
          ))}
        </View>
        <View
          className="absolute bottom-0 inset-x-0 flex-row items-center justify-end gap-2"
          style={{ paddingBottom: bottomPadding, paddingStart: insetStart, paddingEnd: insetEnd }}
        >
          {compact ? (
            <View className="flex-1 items-start">
              <AvatarTrigger.Capsule overPhoto={Boolean(photo)}>
                <View className="size-11 android:size-12 items-center justify-center">
                  <DrawerGlyph icon={CircleUserRoundIcon} />
                </View>
                <View className="h-4 w-px bg-border-subtle" />
                <View className="size-11 android:size-12 items-center justify-center">
                  <DrawerGlyph icon={SettingsIcon} />
                </View>
              </AvatarTrigger.Capsule>
            </View>
          ) : null}
          <Surface shape="pill" tone="chrome">
            <DrawerPressable variant="dockAction">
              <DrawerGlyph icon={SquarePenIcon} />
              <DrawerCaption role="dock">{labels.newChat}</DrawerCaption>
            </DrawerPressable>
          </Surface>
        </View>
      </View>
      <DrawerHeader headerHeight={headerHeight} overPhoto={Boolean(photo)}>
        <DrawerTitle name={labels.brand} active={false} />
        {close ? (
          <Button onPress={close} shape="pill" testID="sidebar-background-preview-done">
            {labels.done}
          </Button>
        ) : (
          <>
            <Surface shape="circle" tone="chrome">
              <View className="size-10 items-center justify-center">
                <DrawerGlyph icon={SearchIcon} />
              </View>
            </Surface>
            {compact ? (
              <Surface shape="circle" tone="chrome">
                <View className="size-10 items-center justify-center">
                  <DrawerGlyph icon={XIcon} />
                </View>
              </Surface>
            ) : null}
          </>
        )}
      </DrawerHeader>
    </PreviewCanvas>
  );
}
