import { useComposerExpansion } from '@cherrystudio/ui/components';
import { type PropsWithChildren, useEffect, useLayoutEffect, useMemo, useState } from 'react';

import { ComposerDraft } from '../ComposerDraft';
import { ComposerProvider } from '../context/ComposerProvider';
import { useManagedComposerAttachments } from '../hooks/useManagedComposerAttachments';
import type { ComposerInitialAttachment } from '../utils/composerAttachments';

type ComposerSessionProviderProps = PropsWithChildren<{
  draftStore?: ComposerDraft;
  sessionKey?: string | number;
  /** Keep the painting workspace active until an explicit dismissal. */
  retainEditing?: boolean;
  isFocused?: boolean;
  workspaceSessionId?: string;
  workspaceFolderId?: string | null;
  initialAttachments?: readonly ComposerInitialAttachment[];
  /** Read once when the session starts; pass a function to defer reading a stored draft. */
  initialDraft?: string | (() => string);
}>;

/** Owns one draft and imports its transient attachments into managed storage. */
export function ComposerSessionProvider({
  children,
  draftStore,
  sessionKey,
  retainEditing,
  isFocused = true,
  initialAttachments,
  initialDraft,
  workspaceSessionId,
  workspaceFolderId,
}: ComposerSessionProviderProps) {
  // Resolve the new draft during render, then retain only the committed session.
  const [fallback] = useState<{
    session?: { key: typeof sessionKey; buffer: ComposerDraft };
  }>(() => ({}));
  const committed = fallback.session;
  const buffer = useMemo(
    () =>
      draftStore ??
      (committed?.key === sessionKey ? committed?.buffer : undefined) ??
      new ComposerDraft(
        typeof initialDraft === 'function' ? initialDraft() : initialDraft,
        initialAttachments,
      ),
    [committed, draftStore, initialAttachments, initialDraft, sessionKey],
  );
  useLayoutEffect(() => {
    fallback.session = draftStore ? undefined : { key: sessionKey, buffer };
  }, [buffer, draftStore, fallback, sessionKey]);
  const attachmentStore = useManagedComposerAttachments(
    buffer,
    workspaceSessionId,
    workspaceFolderId,
  );
  const collapseEditor = useComposerExpansion()?.actions.collapse;

  useEffect(() => collapseEditor?.(), [collapseEditor, sessionKey]);

  return (
    <ComposerProvider
      attachmentStore={attachmentStore}
      draftStore={buffer}
      sessionKey={sessionKey}
      retainEditing={retainEditing}
      isFocused={isFocused}
      failedSend={workspaceSessionId ? draftStore?.failedSend : undefined}
    >
      {children}
    </ComposerProvider>
  );
}
