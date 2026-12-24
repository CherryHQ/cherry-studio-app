import type { PortalBackdropFrameProps } from './portal-backdrop-frame.types';

/** Non-Android passthrough: iOS uses native system GlassView without a root backdrop host. */
export function PortalBackdropFrame({ children }: PortalBackdropFrameProps) {
  return <>{children}</>;
}
