import { useToast } from '@cherrystudio/ui/components';

import type { useVideoTasks } from '@/frontend/data/videos';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';

import { enqueueReviewed, recordSubmissions, type Reviewed } from '../utils/submission';
import type { useStudioDocument } from './useStudioDocument';

export function useSubmission(
  { board, dispatch }: ReturnType<typeof useStudioDocument>,
  jobs: ReturnType<typeof useVideoTasks>,
) {
  const action = useAsyncAction({ mode: 'drop' });
  const { toast } = useToast();
  const { t, format } = useI18n();
  async function submit(orders: Reviewed[]) {
    if (!orders.length) return;
    const result = await action.run(({ signal }) => enqueueReviewed(orders, jobs.start, signal));
    if (result.status === 'failed' || (result.status === 'completed' && !result.value.length)) {
      toast.show({ label: t('videoStudio.admissionFailed'), variant: 'danger' });
      void jobs.refresh();
      return;
    }
    if (result.status !== 'completed') return;
    const next = recordSubmissions(board, result.value);
    dispatch({ type: 'submitted', board: next });
    if (result.value.length !== orders.length) {
      toast.show({
        label: [
          t('videoStudio.partialBatch'),
          format.number(result.value.length) + ' / ' + format.number(orders.length),
        ].join(' · '),
        variant: 'warning',
      });
    }
    return next;
  }
  return { busy: action.isRunning, submit };
}
