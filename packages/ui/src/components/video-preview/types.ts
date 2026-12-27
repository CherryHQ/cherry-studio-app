import type { ReactNode } from 'react';

export type VideoPreviewProps = {
  uri: string | undefined;
  accessibilityLabel: string;
  fallback: ReactNode;
  /** The native controls own playback of an untrimmed file. Mount a segment to play it once. */
  segment?: {
    id: string;
    inMs: number;
    outMs: number;
    muted: boolean;
    onEnd(): void;
  };
  onPosition?(milliseconds: number): void;
  testID?: string;
};
