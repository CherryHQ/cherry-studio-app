import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';

export function useProviderSheetSave(close: () => void) {
  const { isRunning, run } = useAsyncAction();

  function submit(save: () => Promise<boolean>) {
    void run(async ({ isCurrent }) => {
      if ((await save()) && isCurrent()) close();
    });
  }

  return { isSaving: isRunning, submit };
}
