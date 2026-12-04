import { useCallback, useState } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type {
  AudioTranscriptionProgress,
  AudioTranscriptionResult,
} from '@/shared/contracts/voice';
import type { LibraryFile } from '@/shared/data/types/fileLibrary';

export type AudioTranscriptionState = { file: LibraryFile } & (
  | { status: 'running'; progress?: AudioTranscriptionProgress }
  | { status: 'complete'; result: AudioTranscriptionResult }
  | { status: 'failed'; error: unknown }
);

export function useAudioTranscription() {
  const voice = useBackendModule('voice');
  const { abort, run } = useAsyncAction();
  const [state, setState] = useState<AudioTranscriptionState | null>(null);

  const close = useCallback(() => {
    abort({ discard: true });
    setState(null);
  }, [abort]);
  const start = useCallback(
    (file: LibraryFile) => {
      void run(async ({ signal, isCurrent }) => {
        setState({ file, status: 'running' });
        try {
          const result = await voice.transcribeAudio(
            { fileEntryId: file.entry.id, folderId: file.folderId },
            {
              signal,
              onProgress: (progress) => {
                if (isCurrent()) setState({ file, status: 'running', progress });
              },
            },
          );
          if (isCurrent()) setState({ file, status: 'complete', result });
        } catch (error) {
          if (isCurrent()) setState({ file, status: 'failed', error });
        }
      });
    },
    [run, voice],
  );
  return { state, start, close };
}
