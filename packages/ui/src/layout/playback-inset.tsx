import { createContext, type PropsWithChildren, use, useState } from 'react';

const PlaybackInsetContext = createContext(0);
const SetPlaybackInsetContext = createContext<((inset: number) => void) | null>(null);

/** Shares the active reading capsule's top clearance with scrollable content beneath headers. */
export function PlaybackInsetProvider({ children }: PropsWithChildren) {
  const [inset, setInset] = useState(0);

  return (
    <SetPlaybackInsetContext value={setInset}>
      <PlaybackInsetContext value={inset}>{children}</PlaybackInsetContext>
    </SetPlaybackInsetContext>
  );
}

/** Vertical clearance (px) reserved below the header when the reading capsule is visible. */
export function usePlaybackInset() {
  return use(PlaybackInsetContext);
}

export function useSetPlaybackInset() {
  return use(SetPlaybackInsetContext);
}
