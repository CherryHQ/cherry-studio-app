import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { VideoComposition } from '@/shared/data/types/videoEditing';

/** Keep the navigation lock until cancellation has actually settled in the encoder and file writer. */
export function useMovieExport() {
  const editor = useBackendModule('videoEditing');
  const action = useAsyncAction({ mode: 'drop' });
  return {
    busy: action.isRunning,
    stop: () => action.abort(),
    run: (input: VideoComposition, title: string) =>
      action.run(({ signal }) => editor.compose(input, title, signal)),
  };
}
