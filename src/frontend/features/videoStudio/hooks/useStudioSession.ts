import type { ChatTarget } from '@/frontend/appShell/navigation/chat';
import { useBoardReceipts, useVideoTasks } from '@/frontend/data/videos';

import type { StudioAsset } from '../utils/assets';
import { useCanvasActions } from './useCanvasActions';
import { useMovieExport } from './useMovieExport';
import { useStudioDialogue } from './useStudioDialogue';
import { useStudioDocument } from './useStudioDocument';
import { useStudioNavigation } from './useStudioNavigation';
import { useSubmission } from './useSubmission';

export type StudioSource = { asset: StudioAsset; sourceChat?: ChatTarget };

/** One document per route. Clip players and dictation remain scoped to their visible pages. */
export function useStudioSession(source?: StudioSource) {
  const dialogue = useStudioDialogue(source?.asset);
  const document = useStudioDocument(dialogue.hasUnsent);
  const { board, dispatch } = document;
  const jobs = useVideoTasks();
  const submission = useSubmission(document, jobs);
  const movie = useMovieExport();
  const nav = useStudioNavigation({
    ...document,
    startInTalk: !!source,
    dirty: document.dirty || dialogue.hasUnsent,
    busy: document.busy || submission.busy || movie.busy,
  });
  const { page } = nav;
  const ids = board.nodes.flatMap((node) =>
    node.kind === 'video' && node.run ? [node.run.intentId] : [],
  );
  if (page.kind === 'take') ids.push(page.intentId);
  const { receipts, isLoading: loading, refresh: refreshReceipt } = useBoardReceipts(ids);
  const actions = useCanvasActions(document, nav, receipts);
  const select = (id: string | null) => dispatch({ type: 'select', id });
  const onSave = (copy = false) =>
    void document.save(receipts, nav.camera.current?.snapshot() ?? nav.viewport, copy);

  function reference(asset: StudioAsset) {
    dialogue.attach([asset]);
    nav.showTab({ kind: 'talk' });
  }

  return {
    document,
    jobs,
    nav,
    submission,
    movie,
    dialogue,
    receipts,
    loading,
    refreshReceipt,
    actions,
    select,
    onSave,
    reference,
    sourceChat: source?.sourceChat,
  };
}

export type StudioSession = ReturnType<typeof useStudioSession>;
