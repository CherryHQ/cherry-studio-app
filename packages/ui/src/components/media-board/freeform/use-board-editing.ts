import { useLayoutEffect, useMemo } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useCommittedCallback } from '../../../utils/use-committed-callback';
import { type BoardDrag, type BoardItem, hitBoard, resolveDrop } from '../freeform-geometry';
import type { CanvasEditing } from '../use-canvas-camera';
import type { FreeformBoardProps } from './types';

export function useBoardEditing(props: FreeformBoardProps, items: BoardItem[], height: number) {
  const { selectedId } = props;
  const drag = useSharedValue<BoardDrag | null>(null);

  // Model progress and thumbnails can change mid-pan. Keep the recognizers attached and
  // replace only the geometry used for hit testing.
  const geometry = useSharedValue({ items, selectedId, height });
  useLayoutEffect(() => {
    geometry.set({ items, selectedId, height });
  }, [geometry, items, selectedId, height]);

  const drop = useCommittedCallback((action: ReturnType<typeof resolveDrop>) => {
    if (action.type === 'connect') props.onConnect(action.from, action.to);
    else if (action.type === 'port') props.onPort(action.id, action.port, action.point);
    else props.onMove(action.id, action.point);
  });
  const zoom = useCommittedCallback((scale: number) => props.onZoomChange?.(scale));
  const tap = useCommittedCallback((x: number, y: number, scale: number, double: boolean) => {
    const point = { x, y };
    const hit = hitBoard(items, selectedId, point, height, scale);
    if (hit?.port) props.onPort(hit.item.id, hit.port);
    else if (hit) props.onActivate(hit.item.id);
    else if (double) props.onAdd(point);
    else props.onClearSelection();
  });

  const editing = useMemo<CanvasEditing>(
    () => ({
      start: (x, y, scale) => {
        'worklet';
        const point = { x, y };
        const map = geometry.get();
        const hit = hitBoard(map.items, map.selectedId, point, map.height, scale);
        if (!hit) return false;
        drag.set({ ...hit, origin: point, point });
        return true;
      },
      update: (x, y) => {
        'worklet';
        const current = drag.get();
        if (current) drag.set({ ...current, point: { x, y } });
      },
      finish: (commit) => {
        'worklet';
        const current = drag.get();
        drag.set(null);
        if (commit && current) {
          const map = geometry.get();
          scheduleOnRN(drop, resolveDrop(current, map.items, map.height));
        }
      },
      tap: (x, y, scale, double) => {
        'worklet';
        scheduleOnRN(tap, x, y, scale, double);
      },
      zoom: (scale) => {
        'worklet';
        scheduleOnRN(zoom, scale);
      },
    }),
    [drag, drop, geometry, tap, zoom],
  );
  return { drag, editing };
}
