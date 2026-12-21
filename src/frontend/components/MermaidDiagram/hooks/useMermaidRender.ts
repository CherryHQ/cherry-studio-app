import { useEffect, useState, useSyncExternalStore } from 'react';

import { mermaidRenderer } from '../utils/mermaidRenderer';

/** The diagram's cached result, requesting a render when there is none yet. */
export function useMermaidRender(source: string, dark: boolean) {
  const result = useSyncExternalStore(mermaidRenderer.subscribe, () =>
    mermaidRenderer.peek(source, dark),
  );
  useEffect(() => {
    if (!result) void mermaidRenderer.render(source, dark);
  }, [dark, result, source]);

  // Losing a display does not invalidate the SVG shared with other previews and the viewer.
  const [display, setDisplay] = useState({ result, attempt: 0 });
  if (display.result !== result) setDisplay({ result, attempt: 0 });
  if (result?.status !== 'rendered') return result;
  if (display.attempt > 1) return { status: 'failed' } as const;

  const onFailure = () => {
    // Both teardown and a crash can report the same loss. Only the mounted attempt can advance.
    setDisplay((current) =>
      current === display ? { result, attempt: current.attempt + 1 } : current,
    );
  };
  return {
    status: 'rendered' as const,
    view: { diagram: result, attempt: display.attempt, onFailure },
  };
}
