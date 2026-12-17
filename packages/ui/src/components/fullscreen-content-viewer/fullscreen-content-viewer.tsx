import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import DownloadIcon from '@cherrystudio/app-icons/icons/download';
import FileSpreadsheetIcon from '@cherrystudio/app-icons/icons/file-spreadsheet';
import Minimize2Icon from '@cherrystudio/app-icons/icons/minimize-2';
import RotateCwIcon from '@cherrystudio/app-icons/icons/rotate-cw';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { type ReactNode, type Ref, useEffect, useId, useLayoutEffect, useState } from 'react';
import {
  BackHandler,
  type LayoutChangeEvent,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewInstance,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { MarkdownTableAlignment } from '../../markdown/markdown-tables';
import { Button } from '../button';
import { Image } from '../image';
import { Portal } from '../portal';
import { useNavigationOverlay } from '../portal/overlay-navigation';
import { usePortalBackgroundIsolation } from '../portal/portal-accessibility';
import { SurfaceStatusBar } from '../surface-status-bar';
import { Glyph } from '../typography/glyph';
import {
  FullscreenContentTrigger,
  type FullscreenContentTriggerProps,
} from './fullscreen-content-trigger';
import { useFullscreenZoom } from './use-fullscreen-zoom';

export type { FullscreenContentTriggerProps };

export type FullscreenContentViewerLabels = {
  close: string;
  copyCsv?: string;
  copyMarkdown?: string;
  landscape: string;
  portrait: string;
  resetZoom?: string;
  saveImage?: string;
  share?: string;
};

export type FullscreenContentViewerProps = {
  /** Ref attached to the unclipped content capture view for Save image / Share. */
  captureRef?: Ref<ViewInstance>;
  children: ReactNode;
  /**
   * `zoom-pan` installs UI-thread pinch-zoom, 2D pan, and double-tap zoom (for tables/charts/media).
   * `interactive` gives full touch/scroll ownership to the child (for interactive HTML WebViews).
   */
  interaction?: 'interactive' | 'zoom-pan';
  isSavingImage?: boolean;
  isSharing?: boolean;
  labels: FullscreenContentViewerLabels;
  onClose: () => void;
  onCopyCsv?: () => void;
  onCopyMarkdown?: () => void;
  onSaveImage?: () => void;
  onShare?: () => void;
  open: boolean;
  testID?: string;
  title?: string;
};

export type FullscreenContentTableProps = {
  alignments?: readonly MarkdownTableAlignment[];
  headers: readonly string[];
  rows: readonly (readonly string[])[];
  testID?: string;
};

export type FullscreenContentMediaProps = {
  accessibilityLabel: string;
  source: string;
  testID?: string;
};

const ZERO_SIZE = { height: 0, width: 0 } as const;
const ALIGN_TEXT_CLASS: Record<Exclude<MarkdownTableAlignment, null>, string> = {
  center: 'text-center',
  left: 'text-left',
  right: 'text-right',
};

/**
 * Monochrome fullscreen viewer for rich chat outputs (tables, charts, interactive HTML).
 * Supports pinch-zoom, 2D pan, in-viewer landscape viewing toggle, and optional export actions.
 */
function Viewer({
  captureRef,
  children,
  interaction = 'zoom-pan',
  isSavingImage = false,
  isSharing = false,
  labels,
  onClose,
  onCopyCsv,
  onCopyMarkdown,
  onSaveImage,
  onShare,
  open,
  testID = 'fullscreen-content-viewer',
  title,
}: FullscreenContentViewerProps) {
  const insets = useSafeAreaInsets();
  const portalId = useId();
  const [viewerState, setViewerState] = useState({
    isLandscape: false,
    isZoomed: false,
    open,
  });
  const [stageLayout, setStageLayout] = useState(ZERO_SIZE);
  const [contentLayout, setContentLayout] = useState(ZERO_SIZE);

  usePortalBackgroundIsolation(open);
  useNavigationOverlay(open, onClose, open);

  if (viewerState.open !== open) {
    setViewerState({ isLandscape: false, isZoomed: false, open });
  }

  const isLandscape = viewerState.isLandscape;
  const isZoomed = viewerState.isZoomed;

  const logicalViewport = isLandscape
    ? { height: stageLayout.width, width: stageLayout.height }
    : stageLayout;

  const zoom = useFullscreenZoom({
    content: contentLayout,
    isLandscape,
    onZoomChange: (zoomed) =>
      setViewerState((current) =>
        current.isZoomed === zoomed ? current : { ...current, isZoomed: zoomed },
      ),
    stage: stageLayout,
    viewport: logicalViewport,
  });
  const { resetImmediate } = zoom;

  useLayoutEffect(() => {
    if (!open) {
      resetImmediate();
    }
  }, [open, resetImmediate]);

  useEffect(() => {
    if (!open || Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => {
      subscription.remove();
    };
  }, [onClose, open]);

  if (!open) return null;

  const toggleLandscape = () => {
    zoom.reset();
    setViewerState((current) => ({
      ...current,
      isLandscape: !current.isLandscape,
      isZoomed: false,
    }));
  };

  const handleStageLayout = (event: LayoutChangeEvent) => {
    const { height, width } = event.nativeEvent.layout;
    setStageLayout((current) =>
      current.width === width && current.height === height ? current : { height, width },
    );
  };

  const handleContentLayout = (event: LayoutChangeEvent) => {
    const { height, width } = event.nativeEvent.layout;
    setContentLayout((current) =>
      current.width === width && current.height === height ? current : { height, width },
    );
  };

  const hasActions = Boolean(onCopyMarkdown || onCopyCsv || onSaveImage || onShare);
  const stageFrameStyle =
    logicalViewport.width > 0 && logicalViewport.height > 0
      ? {
          height: logicalViewport.height,
          transform: isLandscape ? [{ rotate: '90deg' }] : undefined,
          width: logicalViewport.width,
        }
      : styles.fill;

  return (
    <Portal name={`fullscreen-content-viewer-${portalId}`}>
      <View
        accessibilityViewIsModal
        className="bg-background"
        onAccessibilityEscape={onClose}
        style={StyleSheet.absoluteFill}
        testID={testID}
      >
        <SurfaceStatusBar />
        <View
          className="border-b border-border-subtle bg-background"
          style={{
            paddingLeft: Math.max(insets.left, 12),
            paddingRight: Math.max(insets.right, 12),
            paddingTop: insets.top,
          }}
        >
          <View className="min-h-12 flex-row items-center justify-between gap-2 py-1.5">
            <Button
              accessibilityLabel={labels.close}
              haptic="light"
              icon={<Glyph icon={XIcon} size="control" tone="default" />}
              onPress={onClose}
              shape="pill"
              size="sm"
              testID={`${testID}-close`}
              variant="ghost"
            />
            {title ? (
              <Text
                accessibilityRole="header"
                className="min-w-0 flex-1 text-center font-medium text-foreground text-sm"
                numberOfLines={1}
              >
                {title}
              </Text>
            ) : (
              <View className="flex-1" />
            )}
            <View className="flex-row items-center gap-1">
              {interaction === 'zoom-pan' && isZoomed ? (
                <Button
                  accessibilityLabel={labels.resetZoom ?? labels.close}
                  haptic="light"
                  icon={<Glyph icon={Minimize2Icon} size="inline" tone="default" />}
                  onPress={zoom.reset}
                  shape="pill"
                  size="sm"
                  testID={`${testID}-reset-zoom`}
                  variant="secondary"
                />
              ) : null}
              <Button
                accessibilityLabel={isLandscape ? labels.portrait : labels.landscape}
                accessibilityState={{ selected: isLandscape }}
                haptic="selection"
                icon={
                  <Glyph
                    icon={RotateCwIcon}
                    size="inline"
                    tone={isLandscape ? 'default' : 'muted'}
                  />
                }
                onPress={toggleLandscape}
                shape="pill"
                size="sm"
                testID={`${testID}-landscape`}
                variant={isLandscape ? 'secondary' : 'ghost'}
              />
            </View>
          </View>
        </View>

        {interaction === 'interactive' ? (
          <View
            className="flex-1 items-center justify-center overflow-hidden bg-background"
            onLayout={handleStageLayout}
            testID={`${testID}-stage`}
          >
            <View
              className="items-center justify-center overflow-hidden"
              style={stageFrameStyle}
              testID={`${testID}-orientation-frame`}
            >
              <View
                ref={captureRef}
                className="size-full bg-background"
                collapsable={false}
                testID={`${testID}-interactive-content`}
              >
                {children}
              </View>
            </View>
          </View>
        ) : (
          <GestureDetector gesture={zoom.gesture}>
            <View
              className="flex-1 items-center justify-center overflow-hidden bg-background"
              onLayout={handleStageLayout}
              testID={`${testID}-stage`}
            >
              <View
                className="items-center justify-center overflow-hidden"
                style={stageFrameStyle}
                testID={`${testID}-orientation-frame`}
              >
                <Animated.View style={zoom.animatedStyle}>
                  <View
                    ref={captureRef}
                    className="items-center bg-background p-4"
                    collapsable={false}
                    onLayout={handleContentLayout}
                    style={
                      logicalViewport.width > 0 ? { minWidth: logicalViewport.width } : undefined
                    }
                    testID={`${testID}-zoom-content`}
                  >
                    {children}
                  </View>
                </Animated.View>
              </View>
            </View>
          </GestureDetector>
        )}

        {hasActions ? (
          <View
            className="border-t border-border-subtle bg-background"
            style={{
              paddingBottom: Math.max(insets.bottom, 12),
              paddingLeft: insets.left,
              paddingRight: insets.right,
            }}
          >
            <ScrollView
              contentContainerClassName="flex-row items-center gap-2 px-4 pt-2.5"
              horizontal
              showsHorizontalScrollIndicator={false}
            >
              {onCopyMarkdown && labels.copyMarkdown ? (
                <Button
                  haptic="light"
                  icon={<Glyph icon={CopyIcon} size="inherit" />}
                  onPress={onCopyMarkdown}
                  shape="pill"
                  size="sm"
                  testID={`${testID}-copy-markdown`}
                  variant="secondary"
                >
                  <Button.Label numberOfLines={1}>{labels.copyMarkdown}</Button.Label>
                </Button>
              ) : null}
              {onCopyCsv && labels.copyCsv ? (
                <Button
                  haptic="light"
                  icon={<Glyph icon={FileSpreadsheetIcon} size="inherit" />}
                  onPress={onCopyCsv}
                  shape="pill"
                  size="sm"
                  testID={`${testID}-copy-csv`}
                  variant="secondary"
                >
                  <Button.Label numberOfLines={1}>{labels.copyCsv}</Button.Label>
                </Button>
              ) : null}
              {onSaveImage && labels.saveImage ? (
                <Button
                  haptic="light"
                  icon={<Glyph icon={DownloadIcon} size="inherit" />}
                  loading={isSavingImage}
                  onPress={onSaveImage}
                  shape="pill"
                  size="sm"
                  testID={`${testID}-save-image`}
                  variant="secondary"
                >
                  <Button.Label numberOfLines={1}>{labels.saveImage}</Button.Label>
                </Button>
              ) : null}
              {onShare && labels.share ? (
                <Button
                  haptic="light"
                  icon={<Glyph icon={ShareIcon} size="inherit" />}
                  loading={isSharing}
                  onPress={onShare}
                  shape="pill"
                  size="sm"
                  testID={`${testID}-share`}
                  variant="default"
                >
                  <Button.Label numberOfLines={1}>{labels.share}</Button.Label>
                </Button>
              ) : null}
            </ScrollView>
          </View>
        ) : null}
      </View>
    </Portal>
  );
}

function columnWidthClass(maxLength: number): string {
  if (maxLength <= 10) return 'w-28';
  if (maxLength <= 18) return 'w-36';
  if (maxLength <= 28) return 'w-48';
  return 'w-60';
}

/**
 * Unclipped, token-styled table surface rendered inside FullscreenContentViewer so wide GFM
 * tables pan, zoom, and screenshot cleanly without fighting an inner scroll container.
 */
function Table({
  alignments,
  headers,
  rows,
  testID = 'fullscreen-table',
}: FullscreenContentTableProps) {
  const headerCounts = new Map<string, number>();
  const columns = headers.map((header, columnIndex) => {
    let maxLength = header.length;
    for (const row of rows) {
      const value = row[columnIndex];
      if (value && value.length > maxLength) maxLength = value.length;
    }
    const seen = headerCounts.get(header) ?? 0;
    headerCounts.set(header, seen + 1);
    return {
      alignment: alignments?.[columnIndex] ?? null,
      header,
      index: columnIndex,
      key: `col:${header}:${seen}`,
      widthClass: columnWidthClass(maxLength),
    };
  });

  const rowCounts = new Map<string, number>();
  const keyedRows = rows.map((cells) => {
    const signature = cells.join('\u001f');
    const seen = rowCounts.get(signature) ?? 0;
    rowCounts.set(signature, seen + 1);
    return { cells, key: `row:${signature}:${seen}` };
  });

  return (
    <View className="overflow-hidden rounded-xl border border-border bg-background" testID={testID}>
      <View className="flex-row border-b border-border bg-secondary">
        {columns.map((column) => (
          <View
            key={column.key}
            className={`${column.widthClass} shrink-0 justify-center px-3 py-2.5 ${column.index > 0 ? 'border-l border-border-subtle' : ''}`}
          >
            <Text
              className={`font-semibold text-foreground text-sm ${column.alignment ? ALIGN_TEXT_CLASS[column.alignment] : 'text-left'}`}
            >
              {column.header}
            </Text>
          </View>
        ))}
      </View>
      {keyedRows.map((row, rowPos) => (
        <View
          key={row.key}
          className={`flex-row bg-background ${rowPos < keyedRows.length - 1 ? 'border-b border-border-subtle' : ''}`}
        >
          {columns.map((column) => (
            <View
              key={`${row.key}:${column.key}`}
              className={`${column.widthClass} shrink-0 justify-center px-3 py-2 ${column.index > 0 ? 'border-l border-border-subtle' : ''}`}
            >
              <Text
                className={`text-foreground text-sm ${column.alignment ? ALIGN_TEXT_CLASS[column.alignment] : 'text-left'}`}
              >
                {row.cells[column.index] ?? ''}
              </Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function Media({
  accessibilityLabel,
  source,
  testID = 'fullscreen-media',
}: FullscreenContentMediaProps) {
  return (
    <View className="aspect-square w-full max-w-full items-center justify-center" testID={testID}>
      <Image
        accessibilityLabel={accessibilityLabel}
        cachePolicy="memory-disk"
        className="size-full"
        contentFit="contain"
        source={source}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});

export const FullscreenContentViewer = Object.assign(Viewer, {
  Media,
  Table,
  Trigger: FullscreenContentTrigger,
});
