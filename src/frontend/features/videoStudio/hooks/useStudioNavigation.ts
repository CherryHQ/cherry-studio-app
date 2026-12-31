import type { FreeformBoardHandle, MediaPoint, MediaPort } from '@cherrystudio/ui/components';
import { usePreventRemove } from 'expo-router';
import { useRef, useState } from 'react';
import { Keyboard } from 'react-native';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import { useHideFloatingDock, useLocalEdgeBack } from '@/frontend/appShell/navigationShell/state';
import type { VideoBoard } from '@/shared/data/types/videoBoard';
import type { VideoComposition } from '@/shared/data/types/videoEditing';

import type { StudioAsset } from '../utils/assets';
import type { InputSlot } from '../utils/board';
import type { Proposal } from '../utils/submission';

export type StudioPage =
  | { kind: 'trim'; fileId: string; replaceId?: string }
  | { kind: 'movie'; input: VideoComposition }
  | { kind: 'transfer'; input: VideoComposition }
  | { kind: 'playlist' }
  | { kind: 'timeline' }
  | { kind: 'scenes' }
  | { kind: 'pickClip'; replaceId?: string }
  | { kind: 'clip'; fileId: string; replaceId?: string }
  | { kind: 'tasks' }
  | { kind: 'history' }
  | { kind: 'remix'; id: string }
  | { kind: 'compare'; id: string }
  | { kind: 'take'; intentId: string }
  | { kind: 'review'; proposals: Proposal[] }
  | { kind: 'talk' }
  | { kind: 'home' }
  | { kind: 'canvas' }
  | { kind: 'nodes' }
  | { kind: 'image'; point: MediaPoint; prompt?: string; sourceId?: string }
  | { kind: 'add'; point: MediaPoint }
  | {
      kind: 'assets';
      reference?: boolean;
      point?: MediaPoint;
      target?: { id: string } & InputSlot;
    }
  | {
      kind: 'preview';
      asset: StudioAsset;
      reference?: boolean;
      point?: MediaPoint;
      target?: { id: string } & InputSlot;
    }
  | { kind: 'text'; id: string }
  | { kind: 'video'; id: string }
  | { kind: 'port'; id: string; port: MediaPort; point?: MediaPoint }
  | { kind: 'connect'; from: string; to: string | MediaPoint };

const home: StudioPage = { kind: 'home' };
const canvas: StudioPage = { kind: 'canvas' };

export function useStudioNavigation({
  dirty,
  busy,
  protect,
  startInTalk,
}: {
  dirty: boolean;
  busy: boolean;
  startInTalk: boolean;
  protect: (leave: () => void) => void;
}) {
  const [pages, setPages] = useState<StudioPage[]>(() =>
    startInTalk ? [home, { kind: 'talk' }] : [home],
  );
  const page = pages[pages.length - 1];
  const fromTimeline = pages.some((item) => item.kind === 'timeline');
  const fromTalk = pages[1]?.kind === 'talk';
  const camera = useRef<FreeformBoardHandle>(null);
  const [viewport, setViewport] = useState<VideoBoard['viewport']>();
  function remember() {
    Keyboard.dismiss();
    if (camera.current) setViewport(camera.current.snapshot());
  }
  function push(next: StudioPage) {
    remember();
    setPages((current) => [...current, next]);
  }
  function back() {
    if (busy) return;
    remember();
    setPages((current) => (current.length > 1 ? current.slice(0, -1) : current));
  }
  function showBoard(position?: VideoBoard['viewport']) {
    remember();
    if (position) setViewport(position);
    setPages([home, canvas]);
  }
  function showMovie(fileId: string) {
    remember();
    setPages([
      home,
      canvas,
      { kind: 'timeline' },
      { kind: 'preview', asset: { fileId, media: 'video' } },
    ]);
  }
  function showTimeline() {
    remember();
    setPages([home, canvas, { kind: 'timeline' }]);
  }
  function focus(point: MediaPoint) {
    showBoard({ x: point.x, y: point.y, zoom: 1 });
  }
  function inspect(id: string, kind: 'video' | 'text') {
    remember();
    if (fromTimeline) {
      setPages([home, canvas, { kind: 'timeline' }, { kind, id }]);
      return;
    }
    setPages([home, fromTalk ? { kind: 'talk' } : canvas, { kind, id }]);
  }
  function showTab(tab: Extract<StudioPage, { kind: 'home' | 'assets' | 'talk' }>) {
    remember();
    setPages(tab.kind === 'home' ? [home] : [home, tab]);
  }
  function open(board: VideoBoard) {
    setViewport(board.viewport);
    setPages([home, canvas]);
  }

  useHideFloatingDock(true);
  const local = pages.length > 1;
  useFocusedBackPress(back, local);
  useLocalEdgeBack(back, local);
  const [leaving, setLeaving] = useState(false);
  const allowLeave = usePreventRemove(!leaving && (local || dirty || busy), ({ repeat }) => {
    if (local) return back();
    protect(() => {
      setLeaving(true);
      repeat();
    });
  });
  function leave(next: () => void) {
    if (busy) return;
    protect(() => {
      setLeaving(true);
      allowLeave();
      next();
    });
  }
  return {
    leave,
    page,
    fromTalk,
    fromTimeline,
    showTimeline,
    showMovie,
    push,
    showBoard,
    showTab,
    focus,
    open,
    inspect,
    back,
    local,
    camera,
    viewport,
    center: () => camera.current?.center() ?? viewport ?? { x: 0, y: 0 },
  };
}
