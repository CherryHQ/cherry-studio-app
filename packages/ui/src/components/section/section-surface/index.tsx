import { createContext, type ReactNode } from 'react';

export type SectionSurface = 'card' | 'plain';

/** Standalone rows default to unframed list geometry; card containers opt in explicitly. */
export const SectionSurfaceContext = createContext<SectionSurface>('plain');

/** Internal scope for card-framed rows rendered outside a grouped Section (e.g. SectionSlice, AudioOptions). */
export function SectionCardSurface({ children }: { children: ReactNode }) {
  return <SectionSurfaceContext value="card">{children}</SectionSurfaceContext>;
}
