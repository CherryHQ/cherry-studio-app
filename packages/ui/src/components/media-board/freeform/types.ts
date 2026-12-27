import type { ReactNode, Ref } from 'react';

import type { BoardItem, MediaPoint, MediaPort } from '../freeform-geometry';

export type { MediaPoint, MediaPort };
export type FreeformBoardNode = BoardItem & {
  title: string;
  accessibilityLabel: string;
  preview: ReactNode;
  detail?: string;
  state?: 'pending' | 'error';
  testID?: string;
};

export interface FreeformBoardHandle {
  center(): MediaPoint;
  snapshot(): MediaPoint & { zoom: number };
  fit(): void;
  focus(id: string): void;
  zoomBy(factor: number): void;
}

export interface FreeformBoardProps {
  ref?: Ref<FreeformBoardHandle>;
  initialViewport?: MediaPoint & { zoom: number };
  /** Positions identify card centers in unscaled board space. */
  nodes: readonly FreeformBoardNode[];
  edges: readonly { from: string; to: string }[];
  labels: { input: string; output: string; openHint: string };
  selectedId: string | null;
  onActivate(id: string): void;
  onMove(id: string, point: MediaPoint): void;
  onPort(id: string, port: MediaPort, point?: MediaPoint): void;
  onConnect(from: string, to: string): void;
  onClearSelection(): void;
  onAdd(point: MediaPoint): void;
  onZoomChange?(scale: number): void;
  testID?: string;
}
