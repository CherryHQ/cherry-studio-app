import { useCallback, useEffect, useEffectEvent, useRef } from 'react';

/** Owns selection admission for a composer panel, including dismissal and scope changes. */
export function useComposerPickerSession({
  open,
  scope,
  onShow,
  onHide,
  onScopeEnd,
}: {
  open: boolean;
  scope: string | undefined;
  onShow?: () => void;
  onHide?: () => void;
  onScopeEnd?: () => void;
}) {
  const current = useRef({ open, selection: false });
  const shown = useEffectEvent(() => onShow?.());
  const hidden = useEffectEvent(() => onHide?.());
  const end = useEffectEvent(() => onScopeEnd?.());

  useEffect(
    () => () => {
      current.current.open = false;
      end();
    },
    [scope],
  );
  useEffect(() => {
    current.current = { open, selection: false };
  }, [open, scope]);
  useEffect(() => {
    if (open) shown();
    else hidden();
  }, [open]);

  const close = useCallback(() => {
    current.current.open = false;
  }, []);
  const admit = useCallback(() => {
    const session = current.current;
    if (!session.open || session.selection) return undefined;
    session.selection = true;
    return {
      isCurrent: () => current.current === session && session.open,
      release: () => {
        session.selection = false;
      },
    };
  }, []);
  return { admit, close };
}
