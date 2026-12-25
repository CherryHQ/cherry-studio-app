import { type ComponentType, createElement, useSyncExternalStore } from 'react';

import { mermaidRenderer } from '../../utils/mermaidRenderer';

let cachedPage: ComponentType | undefined;

function getMermaidRendererPage(): ComponentType {
  if (!cachedPage) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy WebView load on first diagram render
    cachedPage = (require('../MermaidRendererPage') as typeof import('../MermaidRendererPage'))
      .MermaidRendererPage;
  }
  return cachedPage;
}

/**
 * Mounts the hidden renderer page while diagrams are waiting and for a minute afterwards. Mount it
 * once, before the root navigator, so opaque screens cover it while it stays laid out.
 */
export function MermaidRendererHost() {
  const active = useSyncExternalStore(mermaidRenderer.subscribe, mermaidRenderer.isActive);
  if (!active) return null;
  return createElement(getMermaidRendererPage());
}
