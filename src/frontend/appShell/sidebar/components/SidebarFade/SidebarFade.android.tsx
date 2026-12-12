import type { SidebarFadeProps } from './SidebarFade.types';

/**
 * Android's experimental blur method needs a full-frame readback on every frame.
 * The drawer follows the finger, so it uses only the color fade from `ScrollShadow`.
 */
export function SidebarFade(_props: SidebarFadeProps) {
  return null;
}
