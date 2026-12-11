import { useEffectEvent, useLayoutEffect, useRef } from 'react';

import { useComposerActions, useComposerAttachments } from '@/frontend/components/Composer';
import { useBackendModule } from '@/frontend/data';

import type { AttachmentPreparation } from './remoteContracts';
import { restoreRemoteInput } from './restoreRemoteInput';

/** Rebuilds the remote draft's local attachment handles once without replacing a newer edit. */
export function useRemoteDraftAttachmentRecovery(
  draftKey: string,
  preparation: AttachmentPreparation | undefined,
  onMissing: (result: Awaited<ReturnType<typeof restoreRemoteInput>>) => void,
) {
  const attachments = useComposerAttachments();
  const { setAttachments } = useComposerActions();
  const files = useBackendModule('file');
  const restoredKey = useRef<string | undefined>(undefined);
  const canRestore = useEffectEvent(() => attachments.length === 0);
  const restore = useEffectEvent(async (signal: AbortSignal) => {
    if (attachments.length || !preparation?.draft?.items.length) return;
    const restored = await restoreRemoteInput(
      {
        parts: preparation.draft.items.map((file) => ({
          type: 'file',
          fileEntryId: file.fileEntryId,
          filename: file.name,
          mediaType: file.mediaType,
        })),
      },
      (id) => files.getUri(id),
    );
    if (signal.aborted || !canRestore()) return;
    setAttachments(restored.attachments);
    if (restored.missing.length) onMissing(restored);
  });
  const hasPreparation = Boolean(preparation);
  useLayoutEffect(() => {
    if (restoredKey.current !== draftKey) restoredKey.current = undefined;
    if (!hasPreparation || restoredKey.current === draftKey) return;
    const controller = new AbortController();
    void restore(controller.signal).then(() => {
      if (!controller.signal.aborted) restoredKey.current = draftKey;
    });
    return () => controller.abort();
  }, [draftKey, hasPreparation]);
}
