import { useToast } from '@cherrystudio/ui/components';
import { useCallback } from 'react';

type Feedback = { success?: string; failure?: string | ((error: unknown) => string) };

/** Domain callers supply translated labels and keep the original error for recovery. */
export function useActionFeedback() {
  const { toast } = useToast();
  return useCallback(
    async <T>(action: () => Promise<T>, labels: Feedback = {}) => {
      try {
        const value = await action();
        if (labels.success) toast.show({ label: labels.success, variant: 'success' });
        return { status: 'completed', value } as const;
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError')
          return { status: 'cancelled' } as const;
        const label = typeof labels.failure === 'function' ? labels.failure(error) : labels.failure;
        if (label) toast.show({ label, variant: 'danger' });
        return { status: 'failed', error } as const;
      }
    },
    [toast],
  );
}
