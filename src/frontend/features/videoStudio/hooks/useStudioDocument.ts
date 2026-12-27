import { useAlert, useToast } from '@cherrystudio/ui/components';
import { useReducer } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';
import type { Creation } from '@/shared/data/types/creation';
import { SafeNameSchema } from '@/shared/data/types/file';
import type { VideoBoard } from '@/shared/data/types/videoBoard';

import { bindOutputs, emptyBoard } from '../utils/board';
import { changeDocument, hasEdits, openDocument } from '../utils/document';

export function useStudioDocument(hasUnsent = false) {
  const { t } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const files = useBackendModule('videoBoards');
  const io = useAsyncAction<'open' | 'save'>({ mode: 'drop' });
  const [document, dispatch] = useReducer(changeDocument, t('videoStudio.untitled'), (title) =>
    openDocument(emptyBoard(title)),
  );
  const { board, baseFileId } = document;
  const dirty = hasEdits(document);

  function protect(onConfirm: () => void) {
    if (io.isRunning) return;
    if (!dirty && !hasUnsent) return onConfirm();
    alert.confirm({
      title: t(hasUnsent ? 'videoStudio.discardDialogue' : 'videoStudio.discard'),
      description: t('videoStudio.discardHint'),
      confirmLabel: t('common.discard'),
      role: 'destructive',
      onConfirm,
    });
  }

  function open(fileId: string | undefined, onOpen: (board: VideoBoard) => void) {
    protect(async () => {
      let next = emptyBoard(t('videoStudio.untitled'));
      if (fileId) {
        const result = await io.run(() => files.load(fileId), { kind: 'open' });
        if (result.status === 'failed') {
          toast.show({ label: t('videoStudio.openError'), variant: 'danger' });
          return;
        }
        if (result.status !== 'completed') return;
        if (result.value.status === 'newer') {
          toast.show({ label: t('videoStudio.newer'), variant: 'danger' });
          return;
        }
        next = result.value.board;
      }
      dispatch({ type: 'open', board: next, fileId });
      onOpen(next);
    });
  }

  function rename() {
    alert.prompt({
      title: t('common.rename'),
      input: {
        accessibilityLabel: t('videoStudio.board'),
        initialValue: board.title,
        autoFocus: true,
      },
      confirmLabel: t('common.save'),
      onConfirm: (raw) => {
        const title = raw.trim();
        if (!SafeNameSchema.safeParse(title).success) {
          toast.show({ label: t('videoStudio.invalidName'), variant: 'danger' });
          return;
        }
        if (title !== board.title) dispatch({ type: 'edit', board: { ...board, title } });
      },
    });
  }

  async function save(
    receipts: ReadonlyMap<string, Creation>,
    viewport?: VideoBoard['viewport'],
    copy = false,
  ) {
    const value = { ...bindOutputs(board, receipts), viewport };
    const result = await io.run(() => files.save(value, copy ? undefined : baseFileId), {
      kind: 'save',
    });
    if (result.status === 'completed') {
      dispatch({ type: 'saved', snapshot: board, fileId: result.value.id });
      toast.show({ label: t('videoStudio.saved'), variant: 'success' });
    } else if (result.status === 'failed') {
      if (baseFileId && !copy)
        alert.confirm({
          title: t('videoStudio.saveError'),
          description: t('videoStudio.copyHint'),
          confirmLabel: t('videoStudio.saveCopy'),
          onConfirm: () => save(receipts, viewport, true),
        });
      else toast.show({ label: t('videoStudio.saveError'), variant: 'danger' });
    }
  }

  return {
    board,
    baseFileId,
    dispatch,
    protect,
    open,
    save,
    rename,
    dirty,
    busy: io.isRunning,
    canUndo: document.past.length > 0,
    canRedo: document.future.length > 0,
  };
}
