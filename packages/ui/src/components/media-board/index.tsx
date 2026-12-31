import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import ImageIcon from '@cherrystudio/app-icons/icons/image';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import MaskedView from '@react-native-masked-view/masked-view';
import { EdgeScrim } from '@ui/materials/edge-scrim';
import { useThemeColor } from '@ui/utils/use-theme-color';
import { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { Image } from '../image';
import { ImageGenerationLoader } from '../loading/image-generation-loader';
import { Typography } from '../typography';
import { layoutMediaBoard, type MediaBoardLayout, type MediaGraph } from './layout-media-board';
import { useCanvasCamera } from './use-canvas-camera';

export type MediaBoardCard = {
  aspectRatio: number;
  accessibilityLabel: string;
  caption?: string;
  detail?: string;
  sequence?: number;
  state?: 'pending' | 'error';
  thumbnail?: { uri: string; recyclingKey: string; badge?: string; count?: number };
  testIDs?: { item?: string; badge?: string; caption?: string; title?: string };
};

export type MediaBoardNode = {
  id: string;
  /** External sources are placed one column before the first item that uses them. */
  source?: boolean;
  /** An unresolved item keeps its position without rendering a target. */
  card?: MediaBoardCard;
};

type Labels = { inspectCaption: string; copyCaptionHint: string; openHint: string };
export type MediaBoardProps = {
  active: boolean;
  /** Items arrive in dependency order. The feature owns identity and lineage. */
  graph: { nodes: readonly MediaBoardNode[]; edges: MediaGraph['edges'] };
  labels: Labels;
  onClearSelection: () => void;
  onActivate: (id: string) => void;
  onCopyCaption?: (text: string) => void;
  onInspectCaption?: (id: string) => void;
  selectedId: string | null;
  testID?: string;
};

const DEFAULT_IMAGE_WIDTH = 120;
const DEFAULT_IMAGE_HEIGHT = 160;
const CARD_AREA = DEFAULT_IMAGE_WIDTH * DEFAULT_IMAGE_HEIGHT;
const MIN_CARD_WIDTH = 96;
const MAX_CARD_WIDTH = 176;
const MIN_CARD_HEIGHT = 88;
const MAX_CARD_HEIGHT = 184;
const LABEL_HEIGHT = 22;
const CAPTION_PREVIEW_HEIGHT = 40;
const CAPTION_GAP = 8;
const CAPTION_HIT_SLOP = { bottom: 10, left: 6, right: 6, top: 6 } as const;
const COLUMN_GAP = 36;
const ROW_GAP = 48;
const MIN_SCALE = 0.35;
const FIT_SCALE = 0.6;
const MAX_SCALE = 2;
const HEADER_SPACE = 64;
const HEADER_FADE = 72;
const COMPOSER_SPACE = 120;
const EDGE_STROKE_PAD = 2;
// Android `react-native-svg` rasterizes each `<Svg>` into a full-bounds ARGB_8888 Bitmap on the
// UI thread, and RecordingCanvas throws above 100 MiB. Keep every edge bitmap far below both that
// limit and common GPU texture limits.
const MAX_EDGE_SVG_SIDE_PX = 2048;
const MAX_EDGE_SVG_BYTES = 8 * 1024 * 1024;

type Dimensions = { height: number; width: number };
type NodeFrame = Dimensions & { footerHeight: number; pending: boolean; totalHeight: number };
type ResolvedEdge = {
  isLive: boolean;
  key: string;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
};

function buildEdgePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  originX: number,
  originY: number,
): string {
  const localX1 = x1 - originX;
  const localY1 = y1 - originY;
  const localX2 = x2 - originX;
  const localY2 = y2 - originY;
  const localMiddle = (localX1 + localX2) / 2;
  return `M${localX1},${localY1} C${localMiddle},${localY1} ${localMiddle},${localY2} ${localX2},${localY2}`;
}

function fitEdgeBitmapBox(
  boxWidth: number,
  boxHeight: number,
  density: number,
): { height: number; scaledX: boolean; scaledY: boolean; width: number } {
  const maxSideDp = MAX_EDGE_SVG_SIDE_PX / density;
  const sideOverX = Math.ceil(boxWidth * density) > MAX_EDGE_SVG_SIDE_PX;
  const sideOverY = Math.ceil(boxHeight * density) > MAX_EDGE_SVG_SIDE_PX;
  const w0 = sideOverX ? maxSideDp : boxWidth;
  const h0 = sideOverY ? maxSideDp : boxHeight;
  const cappedPixelWidth = Math.min(MAX_EDGE_SVG_SIDE_PX, Math.ceil(w0 * density));
  const cappedPixelHeight = Math.min(MAX_EDGE_SVG_SIDE_PX, Math.ceil(h0 * density));
  const cappedBytes = cappedPixelWidth * cappedPixelHeight * 4;
  const areaScale =
    cappedBytes > MAX_EDGE_SVG_BYTES ? Math.sqrt(MAX_EDGE_SVG_BYTES / cappedBytes) : 1;
  const scaledX = sideOverX || areaScale < 1;
  const scaledY = sideOverY || areaScale < 1;
  let width = scaledX ? Math.max(1, Math.floor(w0 * areaScale)) : boxWidth;
  let height = scaledY ? Math.max(1, Math.floor(h0 * areaScale)) : boxHeight;
  if (scaledX && width > 1 && Math.ceil(width * density) > MAX_EDGE_SVG_SIDE_PX) {
    width -= 1;
  }
  if (scaledY && height > 1 && Math.ceil(height * density) > MAX_EDGE_SVG_SIDE_PX) {
    height -= 1;
  }
  if (scaledX && scaledY) {
    while (
      (width > 1 || height > 1) &&
      Math.ceil(width * density) * Math.ceil(height * density) * 4 > MAX_EDGE_SVG_BYTES
    ) {
      if (width >= height) {
        width -= 1;
      } else {
        height -= 1;
      }
    }
  }
  return { height, scaledX: width < boxWidth, scaledY: height < boxHeight, width };
}

function cardImageSize(aspectRatio: number): Dimensions {
  const safeRatio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const targetWidth = Math.sqrt(CARD_AREA * safeRatio);
  const width = Math.round(Math.min(MAX_CARD_WIDTH, Math.max(MIN_CARD_WIDTH, targetWidth)));
  const height = Math.round(
    Math.min(MAX_CARD_HEIGHT, Math.max(MIN_CARD_HEIGHT, width / safeRatio)),
  );
  return { height, width };
}

/** Only recognize card actions when the viewport has yielded the gesture. */
export function MediaBoard({
  active,
  graph,
  labels,
  onActivate,
  onClearSelection,
  onCopyCaption,
  onInspectCaption,
  selectedId,
  testID,
}: MediaBoardProps) {
  const {
    fontScale,
    height: screenHeight,
    scale: displayScale = 1,
    width: screenWidth,
  } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [pixelSizes, setPixelSizes] = useState<Record<string, Dimensions>>({});
  const scaledFont = Math.max(1, fontScale);
  const density = Number.isFinite(displayScale) && displayScale > 0 ? displayScale : 1;
  const labelHeight = LABEL_HEIGHT * scaledFont;
  const captionPreviewHeight = Math.ceil(CAPTION_PREVIEW_HEIGHT * scaledFont);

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
    const frames = new Map<string, NodeFrame>();
    for (const ref of graph.nodes) {
      const node = ref.card;
      if (!node) continue;
      const loaded = pixelSizes[ref.id];
      const ratio = loaded && loaded.height > 0 ? loaded.width / loaded.height : node.aspectRatio;
      const imageSize = cardImageSize(ratio);
      const hasCaption = Boolean(node.caption?.trim());
      const footerHeight = hasCaption ? CAPTION_GAP + captionPreviewHeight : 0;
      frames.set(ref.id, {
        ...imageSize,
        pending: node.state === 'pending',
        footerHeight,
        totalHeight: labelHeight + imageSize.height + footerHeight,
      });
    }
    return frames;
  }, [graph.nodes, labelHeight, pixelSizes, captionPreviewHeight]);

  const layout = useMemo(
    () =>
      layoutMediaBoard(graph, {
        columnGap: COLUMN_GAP,
        getNodeSize: (id) => {
          const frame = nodeFrames.get(id);
          return frame ? { height: frame.totalHeight, width: frame.width } : undefined;
        },
        nodeHeight: labelHeight + DEFAULT_IMAGE_HEIGHT + CAPTION_GAP + captionPreviewHeight,
        nodeWidth: DEFAULT_IMAGE_WIDTH,
        rowGap: ROW_GAP,
      }),
    [graph, labelHeight, nodeFrames, captionPreviewHeight],
  );
  const selected = selectedId ? layout.nodes.get(selectedId) : undefined;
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
    itemCount: graph.nodes.length,
    maxScale: MAX_SCALE,
    minScale: MIN_SCALE,
    viewportHeight: screenHeight,
    viewportWidth: screenWidth,
  });
  const canvasFrameStyle = useMemo(
    () => ({ height: canvasHeight, width: layout.width }),
    [canvasHeight, layout.width],
  );

  return (
    <GestureDetector gesture={gesture}>
      <View className="flex-1 overflow-hidden bg-background">
        <Pressable
          accessible={false}
          onPress={() => {
            if (!shouldIgnorePress()) onClearSelection();
          }}
          style={StyleSheet.absoluteFill}
          testID={testID}
        />
        <Animated.View
          pointerEvents="box-none"
          style={[styles.canvasLayer, canvasFrameStyle, contentStyle]}
        >
          {graph.edges.length > 0 ? (
            <MediaBoardEdges
              density={density}
              edges={graph.edges}
              labelHeight={labelHeight}
              layoutNodes={layout.nodes}
              nodeFrames={nodeFrames}
            />
          ) : null}
          {graph.nodes.map((ref) => {
            const node = ref.card;
            const position = layout.nodes.get(ref.id);
            const frame = nodeFrames.get(ref.id);
            if (!node || !position || !frame) return null;

            return (
              <BoardNodeCard
                active={active}
                cardHeight={frame.height}
                cardWidth={frame.width}
                isSelected={ref.id === selectedId}
                key={ref.id}
                id={ref.id}
                labels={labels}
                labelHeight={labelHeight}
                node={node}
                onCopyCaption={
                  onCopyCaption
                    ? (text) => {
                        if (!shouldIgnorePress()) onCopyCaption(text);
                      }
                    : undefined
                }
                onInspectCaption={
                  onInspectCaption
                    ? () => {
                        if (!shouldIgnorePress()) onInspectCaption(ref.id);
                      }
                    : undefined
                }
                onPixelSize={handlePixelSize}
                onPress={() => {
                  if (!shouldIgnorePress()) onActivate(ref.id);
                }}
                pixelSize={pixelSizes[ref.id]}
                footerHeight={frame.footerHeight}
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

const MediaBoardEdges = memo(function MediaBoardEdges({
  density,
  edges,
  labelHeight,
  layoutNodes,
  nodeFrames,
}: {
  density: number;
  edges: MediaGraph['edges'];
  labelHeight: number;
  layoutNodes: MediaBoardLayout['nodes'];
  nodeFrames: ReadonlyMap<string, NodeFrame>;
}) {
  const edgeColor = useThemeColor('foreground');
  const segments: ResolvedEdge[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const edge of edges) {
    const from = layoutNodes.get(edge.from);
    const to = layoutNodes.get(edge.to);
    if (!from || !to) continue;
    const fromImageHeight = nodeFrames.get(edge.from)?.height ?? DEFAULT_IMAGE_HEIGHT;
    const toImageHeight = nodeFrames.get(edge.to)?.height ?? DEFAULT_IMAGE_HEIGHT;
    const x1 = from.x + from.width + 4;
    const y1 = from.y + labelHeight + fromImageHeight / 2;
    const x2 = to.x - 4;
    const y2 = to.y + labelHeight + toImageHeight / 2;
    if (x1 < minX) minX = x1;
    if (x2 < minX) minX = x2;
    if (x1 > maxX) maxX = x1;
    if (x2 > maxX) maxX = x2;
    if (y1 < minY) minY = y1;
    if (y2 < minY) minY = y2;
    if (y1 > maxY) maxY = y1;
    if (y2 > maxY) maxY = y2;
    segments.push({
      isLive: Boolean(nodeFrames.get(edge.to)?.pending),
      key: `${edge.from}>${edge.to}`,
      x1,
      x2,
      y1,
      y2,
    });
  }

  if (segments.length === 0) return null;

  const combinedLeft = minX - EDGE_STROKE_PAD;
  const combinedTop = minY - EDGE_STROKE_PAD;
  // `react-native-svg`'s `<Svg>` runs `parseInt(width/height, 10)` when setting Yoga styles, so
  // keep every `<Svg>` dimension an integer to avoid truncating padding or drifting `viewBox`.
  const combinedWidth = Math.ceil(maxX - minX + EDGE_STROKE_PAD * 2);
  const combinedHeight = Math.ceil(maxY - minY + EDGE_STROKE_PAD * 2);
  const combinedPixelWidth = Math.ceil(combinedWidth * density);
  const combinedPixelHeight = Math.ceil(combinedHeight * density);

  if (
    combinedPixelWidth <= MAX_EDGE_SVG_SIDE_PX &&
    combinedPixelHeight <= MAX_EDGE_SVG_SIDE_PX &&
    combinedPixelWidth * combinedPixelHeight * 4 <= MAX_EDGE_SVG_BYTES
  ) {
    return (
      <Svg
        height={combinedHeight}
        pointerEvents="none"
        style={{ left: combinedLeft, position: 'absolute', top: combinedTop }}
        width={combinedWidth}
      >
        {segments.map((edge) => (
          <Path
            d={buildEdgePath(edge.x1, edge.y1, edge.x2, edge.y2, combinedLeft, combinedTop)}
            fill="none"
            key={edge.key}
            stroke={edgeColor}
            strokeDasharray={edge.isLive ? '4 4' : undefined}
            strokeOpacity={edge.isLive ? 0.55 : 0.28}
            strokeWidth={1.25}
          />
        ))}
      </Svg>
    );
  }

  return (
    <>
      {segments.map((edge) => {
        const left = Math.min(edge.x1, edge.x2) - EDGE_STROKE_PAD;
        const top = Math.min(edge.y1, edge.y2) - EDGE_STROKE_PAD;
        const boxWidth = Math.ceil(Math.abs(edge.x2 - edge.x1) + EDGE_STROKE_PAD * 2);
        const boxHeight = Math.ceil(Math.abs(edge.y2 - edge.y1) + EDGE_STROKE_PAD * 2);
        const { height, scaledX, scaledY, width } = fitEdgeBitmapBox(boxWidth, boxHeight, density);
        const scaled = scaledX || scaledY;
        const style = scaled
          ? {
              left: left + (boxWidth - width) / 2,
              position: 'absolute' as const,
              top: top + (boxHeight - height) / 2,
              transform: [
                { scaleX: scaledX ? boxWidth / width : 1 },
                { scaleY: scaledY ? boxHeight / height : 1 },
              ],
            }
          : { left, position: 'absolute' as const, top };

        return (
          <Svg
            height={height}
            key={edge.key}
            pointerEvents="none"
            preserveAspectRatio={scaled ? 'none' : undefined}
            style={style}
            viewBox={scaled ? `0 0 ${boxWidth} ${boxHeight}` : undefined}
            width={width}
          >
            <Path
              d={buildEdgePath(edge.x1, edge.y1, edge.x2, edge.y2, left, top)}
              fill="none"
              stroke={edgeColor}
              strokeDasharray={edge.isLive ? '4 4' : undefined}
              strokeOpacity={edge.isLive ? 0.55 : 0.28}
              strokeWidth={1.25}
            />
          </Svg>
        );
      })}
    </>
  );
});

function BoardNodeCard({
  active,
  cardHeight,
  cardWidth,
  isSelected,
  labelHeight,
  id,
  labels,
  node,
  onCopyCaption,
  onInspectCaption,
  onPixelSize,
  onPress,
  pixelSize,
  footerHeight,
  x,
  y,
}: {
  active: boolean;
  cardHeight: number;
  cardWidth: number;
  isSelected: boolean;
  labelHeight: number;
  id: string;
  labels: Labels;
  node: MediaBoardCard;
  onCopyCaption?: (caption: string) => void;
  onInspectCaption?: () => void;
  onPixelSize: (nodeId: string, size: Dimensions) => void;
  onPress: () => void;
  pixelSize: Dimensions | undefined;
  footerHeight: number;
  x: number;
  y: number;
}) {
  const { thumbnail, caption = '', detail, sequence } = node;
  const hasCaption = caption.trim().length > 0;
  const label = (
    <View
      className="flex-row items-center gap-1.5"
      style={{ height: labelHeight, width: cardWidth }}
    >
      {sequence !== undefined ? (
        <Text className="font-mono text-[11px] text-foreground">
          {String(sequence).padStart(2, '0')}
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
      {hasCaption && onInspectCaption ? (
        <Pressable
          accessibilityLabel={labels.inspectCaption}
          accessibilityRole="button"
          className="active:opacity-70"
          hitSlop={8}
          onPress={onInspectCaption}
          testID={node.testIDs?.title}
        >
          {label}
        </Pressable>
      ) : (
        label
      )}
      <Pressable
        accessibilityHint={isSelected ? labels.openHint : undefined}
        accessibilityLabel={node.accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
        className="items-center justify-center overflow-hidden rounded-md border border-border-subtle bg-secondary active:opacity-80"
        onPress={onPress}
        style={{ height: cardHeight, width: cardWidth }}
        testID={node.testIDs?.item}
      >
        {thumbnail ? (
          <Image
            cachePolicy="memory-disk"
            contentFit="cover"
            onLoad={({ source }) => onPixelSize(id, { height: source.height, width: source.width })}
            recyclingKey={thumbnail.recyclingKey}
            source={thumbnail.uri}
            className="size-full"
          />
        ) : node.state === 'pending' ? (
          <ImageGenerationLoader
            accessible={false}
            active={active}
            height={cardHeight}
            width={cardWidth}
          />
        ) : node.state === 'error' ? (
          <CircleAlertIcon className="size-5 text-destructive" />
        ) : (
          <ImageIcon className="size-5 text-muted-foreground" />
        )}
        {thumbnail && (thumbnail.badge || (thumbnail.count ?? 0) > 1) ? (
          <View className="absolute top-1.5 right-1.5 flex-row items-center gap-1">
            {thumbnail.badge ? (
              <View
                className="items-center rounded-full bg-constant-black/55 px-1.5 py-0.5"
                testID={node.testIDs?.badge}
              >
                <Text className="font-semibold text-[11px] text-constant-white">
                  {thumbnail.badge}
                </Text>
              </View>
            ) : null}
            {(thumbnail.count ?? 0) > 1 ? (
              <View className="min-w-5 items-center rounded-full bg-constant-black/55 px-1.5 py-0.5">
                <Text className="font-semibold text-[11px] text-constant-white">
                  {thumbnail.count}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </Pressable>
      {hasCaption ? (
        <View style={{ paddingTop: CAPTION_GAP }}>
          <Pressable
            accessibilityHint={onCopyCaption ? labels.copyCaptionHint : undefined}
            accessibilityLabel={labels.inspectCaption}
            accessibilityRole="button"
            className="flex-row items-start gap-1 rounded-md px-1 py-0.5 active:bg-secondary"
            hitSlop={CAPTION_HIT_SLOP}
            onLongPress={onCopyCaption ? () => onCopyCaption(caption) : undefined}
            onPress={onInspectCaption}
            style={{ width: cardWidth }}
            testID={node.testIDs?.caption}
          >
            <Typography.Caption fit="remaining" numberOfLines={2}>
              {caption}
            </Typography.Caption>
            <View className="pt-0.5">
              <InfoIcon className="size-3 shrink-0 text-muted-foreground" />
            </View>
          </Pressable>
        </View>
      ) : null}
      {isSelected ? (
        <SelectionFrame
          footerHeight={footerHeight}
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
