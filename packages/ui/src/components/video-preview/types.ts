import type { ReactNode, Ref } from 'react';

export type VideoPreviewHandle = {
  /** Pause and read the native presentation time in milliseconds. */
  freeze(): number | undefined;
};

export type VideoPreviewProps = {
  ref?: Ref<VideoPreviewHandle>;
  suspended?: boolean;
  layout?: { width: number; height: number; fit: 'contain' | 'cover' };
  uri: string | undefined;
  accessibilityLabel: string;
  fallback: ReactNode;
  /** The native controls own playback of an untrimmed file. Mount a segment to play it once. */
  segment?: {
    id: string;
    inMs: number;
    outMs: number;
    muted: boolean;
    paused?: boolean;
    onEnd(): void;
  };
  onPosition?(milliseconds: number): void;
  testID?: string;
};
