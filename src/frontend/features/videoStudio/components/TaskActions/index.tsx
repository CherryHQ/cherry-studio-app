import { Button, Typography, useAlert, useToast } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';

import type { useVideoTasks } from '@/frontend/data/videos';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';
import type { VideoTask } from '@/shared/contracts/videos';

import { taskState, videoError } from '../../utils/taskState';

export function TaskActions({
  jobs,
  task,
}: {
  jobs: ReturnType<typeof useVideoTasks>;
  task: VideoTask;
}) {
  const { t } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { run, isRunning } = useAsyncAction({ mode: 'drop' });
  const { checkpoint, job } = task;
  const phase = taskState(task);
  const details =
    job.error?.code === 'VIDEO_ACCOUNT_CHANGED' || phase === 'notSent'
      ? videoError(t, job.error?.code)
      : undefined;
  const taskId = checkpoint && 'taskId' in checkpoint ? checkpoint.taskId : undefined;
  async function act(kind: 'stop' | 'resume') {
    const result = await run(async () => {
      if (kind === 'stop') await jobs.cancel(job.id);
      else await jobs.resume(job.id);
    });
    if (result.status === 'failed') {
      toast.show({ label: t('videoStudio.recoveryFailed'), variant: 'danger' });
      void jobs.refresh();
    }
  }
  return (
    <ContentStack gap="compact">
      {taskId ? (
        <Typography.Compact selectable>
          {[t('videoStudio.remoteId'), taskId].join(' · ')}
        </Typography.Compact>
      ) : null}
      {phase === 'uncertain' ? (
        <Typography.Body tone="error">{t('videoStudio.unknownHint')}</Typography.Body>
      ) : null}
      {details ? <Typography.Body tone="error">{details}</Typography.Body> : null}
      {task.canResume ? (
        <>
          <Typography.Description>{t('videoStudio.recoveryHint')}</Typography.Description>
          <Button loading={isRunning} onPress={() => void act('resume')} testID="video-resume">
            <Button.Label>
              {t(
                checkpoint?.phase === 'downloading'
                  ? 'videoStudio.downloadOnly'
                  : 'videoStudio.resume',
              )}
            </Button.Label>
          </Button>
        </>
      ) : null}
      {task.active ? (
        <Button
          variant="secondary"
          disabled={job.cancelRequested}
          loading={isRunning}
          onPress={() =>
            alert.confirm({
              title: t('videoStudio.stop'),
              description: t('videoStudio.stopHint'),
              confirmLabel: t('videoStudio.stop'),
              onConfirm: () => act('stop'),
            })
          }
        >
          <Button.Label>{t('videoStudio.stop')}</Button.Label>
        </Button>
      ) : null}
    </ContentStack>
  );
}
