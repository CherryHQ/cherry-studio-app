import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';

import { useCommittedCallback } from '../../../utils/use-committed-callback';
import { Typography } from '../../typography';
import {
  type BoardDrag,
  type BoardItem,
  type BoardSize,
  CARD_WIDTH,
  cardCenter,
  fitBoard,
  MAX_ZOOM,
  type MediaPoint,
  MIN_ZOOM,
  PORT_OFFSET,
} from '../freeform-geometry';
import { useCanvasCamera } from '../use-canvas-camera';
import { type BoardCamera, BoardGrid, BoardLinks } from './board-links';
import type { FreeformBoardNode, FreeformBoardProps } from './types';
import { useBoardEditing } from './use-board-editing';
import { usePreviewWindow } from './use-preview-window';
function BoardCard({
  item,
  node,
  showPreview,
  selected,
  labels,
  drag,
  height,
  onActivate,
  onPort,
}: {
  item: BoardItem;
  node: FreeformBoardNode;
  showPreview: boolean;
  selected: boolean;
  drag: SharedValue<BoardDrag | null>;
  height: number;
} & Pick<FreeformBoardProps, 'labels' | 'onActivate' | 'onPort'>) {
  const style = useAnimatedStyle(() => {
    const point = cardCenter(item, drag.get());
    return {
      transform: [{ translateX: point.x - CARD_WIDTH / 2 }, { translateY: point.y - height / 2 }],
    };
  });
  return (
    <Animated.View
      accessible
      accessibilityRole="button"
      accessibilityLabel={node.accessibilityLabel}
      accessibilityState={{ selected, busy: node.state === 'pending' }}
      accessibilityHint={selected ? labels.openHint : undefined}
      accessibilityActions={[
        { name: 'activate' },
        { name: 'input', label: labels.input },
        { name: 'output', label: labels.output },
      ]}
      onAccessibilityAction={(event) => {
        const action = event.nativeEvent.actionName;
        if (action === 'activate') onActivate(item.id);
        else if (action === 'input' || action === 'output') onPort(item.id, action);
      }}
      className="absolute top-0 left-0"
      testID={node.testID}
      style={[{ width: CARD_WIDTH, height, zIndex: selected ? 2 : 1 }, style]}
    >
      <View
        className={`flex-1 gap-2 overflow-hidden rounded-2xl border bg-card p-2 ${selected ? 'border-primary' : node.state === 'error' ? 'border-destructive' : 'border-border-strong'}`}
      >
        <View className="flex-row items-center gap-2 px-1">
          {node.state ? (
            <View
              className={
                node.state === 'error'
                  ? 'size-2 rounded-full bg-destructive'
                  : 'size-2 rounded-full bg-primary'
              }
            />
          ) : null}
          <Typography.Compact numberOfLines={1} emphasis="medium" className="min-w-0 flex-1">
            {node.title}
          </Typography.Compact>
        </View>
        <View className="flex-1 items-center justify-center overflow-hidden rounded-xl bg-secondary">
          {showPreview ? node.preview : null}
        </View>
        <Typography.Caption className="px-1 text-muted-foreground" numberOfLines={1}>
          {node.detail}
        </Typography.Caption>
      </View>
      {selected
        ? ([-1, 1] as const).map((sign) => (
            <View
              key={sign}
              className="absolute size-8 items-center justify-center rounded-full border border-background bg-primary"
              style={{
                top: height / 2 - 16,
                left: CARD_WIDTH / 2 + sign * (CARD_WIDTH / 2 + PORT_OFFSET) - 16,
              }}
            >
              <PlusIcon className="size-4 text-primary-foreground" />
            </View>
          ))
        : null}
    </Animated.View>
  );
}

export function FreeformBoard(props: FreeformBoardProps) {
  const { ref, nodes, edges, labels, onActivate, onPort, selectedId, onZoomChange, testID } = props;
  const { fontScale } = useWindowDimensions();
  const height = 176 + Math.round(40 * (Math.max(1, fontScale) - 1));
  const [viewport, setViewport] = useState<BoardSize>({ width: 0, height: 0 });
  const { width: w, height: h } = viewport;
  // Exclude React content and callbacks from the UI-thread hit map.
  const items = useMemo(() => nodes.map(({ id, x, y }) => ({ id, x, y })), [nodes]);
  const lookup = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const wires = useMemo(() => {
    const seen = new Set<string>();
    return edges.flatMap((edge) => {
      const from = lookup.get(edge.from),
        to = lookup.get(edge.to);
      const key = `${edge.from}>${edge.to}`;
      if (!from || !to || from === to || seen.has(key)) return [];
      seen.add(key);
      return [{ from, to }];
    });
  }, [edges, lookup]);
  const layout = useMemo(() => fitBoard(items, height, viewport), [items, height, viewport]);
  const minZoom = Math.min(MIN_ZOOM, layout.scale);
  const { drag, editing } = useBoardEditing(props, items, height);
  const { gesture, contentStyle, scale, translateX, translateY } = useCanvasCamera({
    editing,
    canvasHeight: h,
    canvasWidth: w,
    centerX: w / 2,
    centerY: h / 2,
    initialScale: 1,
    initialX: w / 2,
    initialY: h / 2,
    itemCount: nodes.length,
    minScale: minZoom,
    maxScale: MAX_ZOOM,
    viewportWidth: w,
    viewportHeight: h,
  });
  const camera: BoardCamera = { scale, translateX, translateY };
  const nearViewport = usePreviewWindow(camera, viewport, height);
  const center = useCommittedCallback(() => ({
    x: (w / 2 - translateX.get()) / scale.get(),
    y: (h / 2 - translateY.get()) / scale.get(),
  }));
  const show = useCommittedCallback((point: MediaPoint, next: number) => {
    const zoom = Math.max(minZoom, Math.min(MAX_ZOOM, next));
    scale.set(zoom);
    translateX.set(w / 2 - point.x * zoom);
    translateY.set(h / 2 - point.y * zoom);
    onZoomChange?.(zoom);
  });
  const fit = useCommittedCallback(() => {
    show(layout, layout.scale);
  });
  const focus = useCommittedCallback((id: string) => {
    const item = lookup.get(id);
    if (item) show(item, Math.min(1, (w - 64) / CARD_WIDTH, (h - 24) / height));
  });
  useImperativeHandle(
    ref,
    () => ({
      fit,
      focus,
      center,
      snapshot: () => ({ ...center(), zoom: scale.get() }),
      zoomBy(factor) {
        show(center(), scale.get() * factor);
      },
    }),
    [center, fit, focus, scale, show],
  );

  const initial = props.initialViewport;
  const prior = useRef({ width: 0, height: 0, count: 0 });
  useLayoutEffect(() => {
    if (!w || !h) return;
    const previous = prior.current;
    prior.current = { width: w, height: h, count: items.length };
    if (!previous.width && initial) show(initial, initial.zoom);
    else if (!previous.width || (!previous.count && items.length)) fit();
    else if (items.length > previous.count && selectedId) focus(selectedId);
    else if (previous.width !== w || previous.height !== h) {
      translateX.set(translateX.get() + (w - previous.width) / 2);
      translateY.set(translateY.get() + (h - previous.height) / 2);
    }
  }, [fit, focus, initial, show, w, h, selectedId, items.length, translateX, translateY]);
  return (
    <GestureDetector gesture={gesture}>
      <View
        className="flex-1 overflow-hidden bg-background"
        testID={testID}
        onLayout={({ nativeEvent: { layout } }) =>
          setViewport({ width: layout.width, height: layout.height })
        }
      >
        <BoardGrid />
        <BoardLinks camera={camera} drag={drag} edges={wires} selectedId={selectedId} />
        <Animated.View pointerEvents="box-none" className="absolute inset-0" style={contentStyle}>
          {nodes.map((node, index) => (
            <BoardCard
              key={node.id}
              item={items[index]}
              node={node}
              showPreview={node.id === selectedId || nearViewport(node)}
              drag={drag}
              selected={node.id === selectedId}
              labels={labels}
              height={height}
              onActivate={onActivate}
              onPort={onPort}
            />
          ))}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}
