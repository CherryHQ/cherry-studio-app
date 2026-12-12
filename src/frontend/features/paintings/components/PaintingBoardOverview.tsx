import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import ImageIcon from '@cherrystudio/app-icons/icons/image';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import { Image, ImageGenerationLoader } from '@cherrystudio/ui/components';
import { EdgeScrim } from '@cherrystudio/ui/materials';
import MaskedView from '@react-native-masked-view/masked-view';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import {
  paintingJobParamValues,
  readPaintingJobFailure,
} from '@/frontend/data/paintings/usePaintingJobs';
import { useCanvasCamera } from '@/frontend/hooks/useCanvasCamera';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { isSvgMediaType } from '@/shared/utils/imageFileTypes';
import { imageParamsAspectRatio } from '@/shared/utils/imageGenerationParams';

import type { PaintingBoardData, PaintingBoardNode } from '../hooks/usePaintingBoard';
import { layoutPaintingBoard } from '../utils/paintingBoardGraph';
import { paintingFailurePresentation } from '../utils/paintingFailurePresentation';

const DEFAULT_IMAGE_WIDTH = 120;
const DEFAULT_IMAGE_HEIGHT = 160;
const CARD_AREA = DEFAULT_IMAGE_WIDTH * DEFAULT_IMAGE_HEIGHT;
const MIN_CARD_WIDTH = 96;
const MAX_CARD_WIDTH = 176;
const MIN_CARD_HEIGHT = 88;
const MAX_CARD_HEIGHT = 184;
const LABEL_HEIGHT = 22;
const PROMPT_PREVIEW_HEIGHT = 40;
const CAPTION_GAP = 8;
const PROMPT_CAPTION_HIT_SLOP = { bottom: 10, left: 6, right: 6, top: 6 } as const;
const COLUMN_GAP = 36;
const ROW_GAP = 48;
const MIN_SCALE = 0.35;
const FIT_SCALE = 0.6;
const MAX_SCALE = 2;
const HEADER_SPACE = 64;
const HEADER_FADE = 72;
const COMPOSER_SPACE = 120;

type Dimensions = { height: number; width: number };

function cardImageSize(aspectRatio: number): Dimensions {
  const safeRatio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const targetWidth = Math.sqrt(CARD_AREA * safeRatio);
  const width = Math.round(Math.min(MAX_CARD_WIDTH, Math.max(MIN_CARD_WIDTH, targetWidth)));
  const height = Math.round(
    Math.min(MAX_CARD_HEIGHT, Math.max(MIN_CARD_HEIGHT, width / safeRatio)),
  );
  return { height, width };
}

function nodeRequestedAspectRatio(node: PaintingBoardNode): number {
  const jobParams =
    node.status.kind === 'generating' || node.status.kind === 'stopped'
      ? paintingJobParamValues(node.status.job)
      : undefined;
  return imageParamsAspectRatio(jobParams ?? node.painting?.params);
}

/**
 * The board as a canvas: generations read left to right, edges run from each
 * input image to what was made from it, and each node is labelled with its
 * place and model. Tapping a node selects it as the image the composer edits;
 * tapping the selected node opens it full screen; tapping the empty canvas
 * clears the selection so the composer starts a new branch. Drag to pan,
 * pinch to zoom around your fingers, double tap to return to the opening view.
 */
export function PaintingBoardOverview({
  active,
  board,
  modelName,
  onClearSelection,
  onCopyPrompt,
  onInspectPrompt,
  onOpen,
  onSelect,
  selectedNodeId,
}: {
  active: boolean;
  board: PaintingBoardData;
  modelName: (node: PaintingBoardNode) => string | undefined;
  onClearSelection: () => void;
  onCopyPrompt?: (prompt: string) => void;
  onInspectPrompt?: (node: PaintingBoardNode) => void;
  onOpen: (nodeId: string) => void;
  onSelect: (nodeId: string) => void;
  selectedNodeId: string | null;
}) {
  const { fontScale, height: screenHeight, width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [pixelSizes, setPixelSizes] = useState<Record<string, Dimensions>>({});
  const scaledFont = Math.max(1, fontScale);
  const labelHeight = LABEL_HEIGHT * scaledFont;
  const promptPreviewHeight = Math.ceil(PROMPT_PREVIEW_HEIGHT * scaledFont);

  const handlePixelSize = useCallback((nodeId: string, nextSize: Dimensions) => {
    setPixelSizes((current) => {
      const existing = current[nodeId];
      if (existing?.width === nextSize.width && existing?.height === nextSize.height) {
        return current;
      }
      return { ...current, [nodeId]: nextSize };
    });
  }, []);

  const nodeFrames = useMemo(() => {
    const frames = new Map<string, Dimensions & { footerHeight: number; totalHeight: number }>();
    for (const ref of board.graph.nodes) {
      const node = board.nodes.get(ref.id);
      if (!node) continue;
      const loaded = pixelSizes[ref.id];
      const ratio =
        loaded && loaded.height > 0 ? loaded.width / loaded.height : nodeRequestedAspectRatio(node);
      const imageSize = cardImageSize(ratio);
      const hasPrompt = Boolean((node.painting?.brief ?? node.painting?.prompt ?? '').trim());
      const footerHeight = hasPrompt ? CAPTION_GAP + promptPreviewHeight : 0;
      frames.set(ref.id, {
        ...imageSize,
        footerHeight,
        totalHeight: labelHeight + imageSize.height + footerHeight,
      });
    }
    return frames;
  }, [board.graph.nodes, board.nodes, labelHeight, pixelSizes, promptPreviewHeight]);

  const layout = useMemo(
    () =>
      layoutPaintingBoard(board.graph, {
        columnGap: COLUMN_GAP,
        getNodeSize: (id) => {
          const frame = nodeFrames.get(id);
          return frame ? { height: frame.totalHeight, width: frame.width } : undefined;
        },
        nodeHeight: labelHeight + DEFAULT_IMAGE_HEIGHT + CAPTION_GAP + promptPreviewHeight,
        nodeWidth: DEFAULT_IMAGE_WIDTH,
        rowGap: ROW_GAP,
      }),
    [board.graph, labelHeight, nodeFrames, promptPreviewHeight],
  );
  const generationNumbers = useMemo(
    () => new Map(board.paintings.map((painting, index) => [painting.id, index + 1])),
    [board.paintings],
  );
  const edgeColor = useThemeColor('foreground');
  const selected = selectedNodeId ? layout.nodes.get(selectedNodeId) : undefined;
  const top = insets.top + HEADER_SPACE;
  const available = Math.max(120, screenHeight - top - insets.bottom - COMPOSER_SPACE);
  // Room under the last row for the selected node's size tag.
  const canvasHeight = layout.height + 40;
  // A board opens whole when it fits at no less than FIT_SCALE; a larger one brings the
  // selected node into view.
  const fitWidth = Math.max(120, screenWidth - 32);
  const initialScale = Math.max(
    FIT_SCALE,
    Math.min(1, fitWidth / Math.max(1, layout.width), available / Math.max(1, layout.height)),
  );
  const scaledWidth = layout.width * initialScale;
  const scaledHeight = layout.height * initialScale;
  const centerX = screenWidth / 2;
  const centerY = top + available / 2;
  const initialX =
    scaledWidth <= fitWidth
      ? (screenWidth - scaledWidth) / 2
      : Math.min(
          16,
          Math.max(
            screenWidth - 16 - scaledWidth,
            screenWidth / 3 - (selected?.x ?? 0) * initialScale,
          ),
        );
  const initialY =
    scaledHeight <= available
      ? top + (available - scaledHeight) / 2
      : Math.min(
          top,
          Math.max(
            top + available - scaledHeight,
            top + available / 3 - (selected?.y ?? 0) * initialScale,
          ),
        );

  const { contentStyle, gesture, shouldIgnorePress } = useCanvasCamera({
    canvasHeight,
    canvasWidth: layout.width,
    centerX,
    centerY,
    focusPoint: selected
      ? { x: selected.x + selected.width / 2, y: selected.y + selected.height / 2 }
      : undefined,
    initialScale,
    initialX,
    initialY,
    itemCount: board.graph.nodes.length,
    maxScale: MAX_SCALE,
    minScale: MIN_SCALE,
    viewportHeight: screenHeight,
    viewportWidth: screenWidth,
  });
  const canvasFrameStyle = useMemo(
    () => ({ height: canvasHeight, width: layout.width }),
    [canvasHeight, layout.width],
  );

  const edges = board.graph.edges.flatMap((edge) => {
    const from = layout.nodes.get(edge.from);
    const to = layout.nodes.get(edge.to);
    if (!from || !to) return [];
    const fromImageHeight = nodeFrames.get(edge.from)?.height ?? DEFAULT_IMAGE_HEIGHT;
    const toImageHeight = nodeFrames.get(edge.to)?.height ?? DEFAULT_IMAGE_HEIGHT;
    const x1 = from.x + from.width + 4;
    const y1 = from.y + labelHeight + fromImageHeight / 2;
    const x2 = to.x - 4;
    const y2 = to.y + labelHeight + toImageHeight / 2;
    const middle = (x1 + x2) / 2;
    return [
      {
        d: `M${x1},${y1} C${middle},${y1} ${middle},${y2} ${x2},${y2}`,
        isLive: board.nodes.get(edge.to)?.status.kind === 'generating',
        key: `${edge.from}>${edge.to}`,
      },
    ];
  });

  return (
    <GestureDetector gesture={gesture}>
      <View className="flex-1 overflow-hidden bg-background">
        <Pressable
          accessible={false}
          onPress={() => {
            if (!shouldIgnorePress()) onClearSelection();
          }}
          style={StyleSheet.absoluteFill}
          testID="painting-board-canvas"
        />
        <Animated.View
          pointerEvents="box-none"
          style={[styles.canvasLayer, canvasFrameStyle, contentStyle]}
        >
          <Svg
            height={canvasHeight}
            pointerEvents="none"
            style={{ left: 0, position: 'absolute', top: 0 }}
            width={layout.width}
          >
            {edges.map((edge) => (
              <Path
                d={edge.d}
                fill="none"
                key={edge.key}
                stroke={edgeColor}
                strokeDasharray={edge.isLive ? '4 4' : undefined}
                strokeOpacity={edge.isLive ? 0.55 : 0.28}
                strokeWidth={1.25}
              />
            ))}
          </Svg>
          {board.graph.nodes.map((ref) => {
            const node = board.nodes.get(ref.id);
            const position = layout.nodes.get(ref.id);
            const frame = nodeFrames.get(ref.id);
            if (!node || !position || !frame) return null;
            const number = node.painting ? generationNumbers.get(node.painting.id) : undefined;
            return (
              <BoardNodeCard
                active={active}
                cardHeight={frame.height}
                cardWidth={frame.width}
                isSelected={ref.id === selectedNodeId}
                key={ref.id}
                labelHeight={labelHeight}
                modelName={modelName(node)}
                node={node}
                number={number}
                onCopyPrompt={
                  onCopyPrompt
                    ? (prompt) => {
                        if (shouldIgnorePress()) return;
                        onCopyPrompt(prompt);
                      }
                    : undefined
                }
                onInspectPrompt={
                  onInspectPrompt
                    ? () => {
                        if (shouldIgnorePress()) return;
                        onInspectPrompt(node);
                      }
                    : undefined
                }
                onPixelSize={handlePixelSize}
                onPress={() => {
                  if (shouldIgnorePress()) return;
                  if (ref.id === selectedNodeId) onOpen(ref.id);
                  else onSelect(ref.id);
                }}
                pixelSize={pixelSizes[ref.id]}
                promptPreviewHeight={promptPreviewHeight}
                x={position.x}
                y={position.y}
              />
            );
          })}
        </Animated.View>
        {/* Fade a themed surface through alpha only, so the header never picks up a dark band. */}
        <MaskedView
          maskElement={
            <EdgeScrim
              colors={['black', 'black', 'transparent']}
              locations={[0, 0.6, 1]}
              pointerEvents="auto"
              style={StyleSheet.absoluteFill}
            />
          }
          pointerEvents="none"
          style={[styles.headerFade, { height: insets.top + HEADER_FADE }]}
        >
          <View className="flex-1 bg-background" />
        </MaskedView>
      </View>
    </GestureDetector>
  );
}

function BoardNodeCard({
  active,
  cardHeight,
  cardWidth,
  isSelected,
  labelHeight,
  modelName,
  node,
  number,
  onCopyPrompt,
  onInspectPrompt,
  onPixelSize,
  onPress,
  pixelSize,
  promptPreviewHeight,
  x,
  y,
}: {
  active: boolean;
  cardHeight: number;
  cardWidth: number;
  isSelected: boolean;
  labelHeight: number;
  modelName: string | undefined;
  node: PaintingBoardNode;
  number: number | undefined;
  onCopyPrompt?: (prompt: string) => void;
  onInspectPrompt?: () => void;
  onPixelSize: (nodeId: string, size: Dimensions) => void;
  onPress: () => void;
  pixelSize: Dimensions | undefined;
  promptPreviewHeight: number;
  x: number;
  y: number;
}) {
  const { t } = useTranslation();
  const thumbnail = node.images[0];
  const prompt = node.painting?.brief ?? node.painting?.prompt ?? '';
  const hasPrompt = prompt.trim().length > 0;
  const detail =
    node.kind === 'import'
      ? t('painting.board.imported')
      : node.status.kind === 'generating'
        ? t('painting.status.generating')
        : node.status.kind === 'stopped'
          ? t(
              paintingFailurePresentation(
                node.status.reason,
                readPaintingJobFailure(node.status.job),
                node.status.job?.error?.message,
              ).titleKey,
            )
          : modelName;
  const label = (
    <View
      className="flex-row items-center gap-1.5"
      style={{ height: labelHeight, width: cardWidth }}
    >
      {number !== undefined ? (
        <Text className="font-mono text-[11px] text-foreground">
          {String(number).padStart(2, '0')}
        </Text>
      ) : null}
      {detail ? (
        <Text className="min-w-0 flex-1 text-[11px] text-muted-foreground" numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View className="absolute" style={{ left: x, top: y, width: cardWidth }}>
      {hasPrompt && onInspectPrompt ? (
        <Pressable
          accessibilityLabel={t('painting.board.showPrompt')}
          accessibilityRole="button"
          className="active:opacity-70"
          hitSlop={8}
          onPress={onInspectPrompt}
          testID={`painting-prompt-${node.id}`}
        >
          {label}
        </Pressable>
      ) : (
        label
      )}
      <Pressable
        accessibilityHint={isSelected ? t('painting.board.openHint') : undefined}
        accessibilityLabel={prompt || t('painting.board.importedImage')}
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
        className="items-center justify-center overflow-hidden rounded-md border border-border-subtle bg-secondary active:opacity-80"
        onPress={onPress}
        style={{ height: cardHeight, width: cardWidth }}
        testID={`painting-board-node-${node.id}`}
      >
        {thumbnail ? (
          <Image
            cachePolicy="memory-disk"
            contentFit="cover"
            onLoad={({ source }) =>
              onPixelSize(node.id, { height: source.height, width: source.width })
            }
            recyclingKey={thumbnail.fileEntryId}
            source={thumbnail.uri}
            style={{ height: '100%', width: '100%' }}
          />
        ) : node.status.kind === 'generating' ? (
          <ImageGenerationLoader
            accessible={false}
            active={active}
            height={cardHeight}
            width={cardWidth}
          />
        ) : node.status.kind === 'stopped' ? (
          <CircleAlertIcon className="size-5 text-destructive" />
        ) : (
          <ImageIcon className="size-5 text-muted-foreground" />
        )}
        {thumbnail && (isSvgMediaType(thumbnail.mediaType) || node.images.length > 1) ? (
          <View className="absolute top-1.5 right-1.5 flex-row items-center gap-1">
            {isSvgMediaType(thumbnail.mediaType) ? (
              <View
                className="items-center rounded-full bg-constant-black/55 px-1.5 py-0.5"
                testID={`painting-board-svg-badge-${node.id}`}
              >
                <Text className="font-semibold text-[11px] text-constant-white">SVG</Text>
              </View>
            ) : null}
            {node.images.length > 1 ? (
              <View className="min-w-5 items-center rounded-full bg-constant-black/55 px-1.5 py-0.5">
                <Text className="font-semibold text-[11px] text-constant-white">
                  {node.images.length}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </Pressable>
      {hasPrompt ? (
        <View style={{ paddingTop: CAPTION_GAP }}>
          <Pressable
            accessibilityHint={onCopyPrompt ? t('painting.board.copyPromptHint') : undefined}
            accessibilityLabel={t('painting.board.showPrompt')}
            accessibilityRole="button"
            className="flex-row items-start gap-1 rounded-md px-1 py-0.5 active:bg-secondary"
            hitSlop={PROMPT_CAPTION_HIT_SLOP}
            onLongPress={onCopyPrompt ? () => onCopyPrompt(prompt) : undefined}
            onPress={onInspectPrompt}
            style={{ width: cardWidth }}
            testID={`painting-prompt-preview-${node.id}`}
          >
            <Text className="min-w-0 flex-1 text-xs text-muted-foreground" numberOfLines={2}>
              {prompt}
            </Text>
            <View className="pt-0.5">
              <InfoIcon className="size-3 shrink-0 text-muted-foreground" />
            </View>
          </Pressable>
        </View>
      ) : null}
      {isSelected ? (
        <SelectionFrame
          footerHeight={hasPrompt ? promptPreviewHeight + CAPTION_GAP : 0}
          height={cardHeight}
          pixelSize={thumbnail ? pixelSize : undefined}
          top={labelHeight}
          width={cardWidth}
        />
      ) : null}
    </View>
  );
}

/** Marks the node the composer will edit: a crisp monochrome outline and its pixel size. */
function SelectionFrame({
  footerHeight,
  height,
  pixelSize,
  top,
  width,
}: {
  footerHeight: number;
  height: number;
  pixelSize: Dimensions | undefined;
  top: number;
  width: number;
}) {
  return (
    <View pointerEvents="none" style={[styles.selection, { height, top, width }]}>
      <View
        className="absolute rounded-lg border-[1.5px] border-foreground"
        style={styles.outline}
      />
      {pixelSize ? (
        <View
          className="absolute items-center"
          style={[styles.sizeTag, { top: height + footerHeight + 10 }]}
        >
          <View className="rounded-sm bg-foreground px-1.5 py-0.5">
            <Text className="font-mono text-[11px] text-background">
              {pixelSize.width} × {pixelSize.height}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  canvasLayer: { left: 0, position: 'absolute', top: 0 },
  headerFade: { left: 0, position: 'absolute', right: 0, top: 0 },
  outline: { bottom: -3, left: -3, right: -3, top: -3 },
  selection: { left: 0, position: 'absolute' },
  sizeTag: { left: -40, right: -40 },
});
