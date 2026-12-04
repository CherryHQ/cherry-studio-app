import { useEffect, useState } from 'react';

const MIN_ACTIVITY_DURATION_MS = 1200;

/** Fast calls update one live row without cycling its activity label every frame. */
export function useToolGroupActivity(
  title: string,
  toolName: string | undefined,
  shouldStabilize: boolean,
) {
  const [display, setDisplay] = useState(() => ({ title, toolName, changedAt: Date.now() }));
  useEffect(() => {
    if (display.title === title && display.toolName === toolName) return;
    const delay = shouldStabilize
      ? Math.max(0, MIN_ACTIVITY_DURATION_MS - (Date.now() - display.changedAt))
      : 0;
    const timer = setTimeout(() => setDisplay({ title, toolName, changedAt: Date.now() }), delay);
    return () => clearTimeout(timer);
  }, [display, shouldStabilize, title, toolName]);
  return shouldStabilize ? display : { title, toolName };
}
