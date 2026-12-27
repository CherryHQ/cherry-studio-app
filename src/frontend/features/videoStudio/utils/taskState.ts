import type { LocaleFormat, Translate } from '@/frontend/i18n';
import type { VideoTask } from '@/shared/contracts/videos';
import type { Creation } from '@/shared/data/types/creation';

export function taskState(task?: VideoTask, receipt?: Creation) {
  if (receipt?.kind === 'video') return receipt.files.output.length ? 'saved' : 'recorded';
  if (!task) return 'missing';
  const { active, checkpoint, job } = task;
  if (job.status === 'completed') return 'recorded';
  if (active && job.cancelRequested) return 'stopping';
  switch (checkpoint?.phase) {
    case 'polling':
      return active ? 'running' : 'paused';
    case 'submitting':
      return active ? 'sending' : 'uncertain';
    case 'rejected':
      return 'rejected';
    case 'downloading':
      if (active) return 'downloading';
      return checkpoint.files.length > 0 ? 'partial' : 'download';
    default:
      if (active) return 'queued';
      return job.status === 'cancelled' ? 'cancelled' : 'notSent';
  }
}

/** A finished job checkpoint is not a backup file list after a receipt or file is deleted. */
export function visibleOutputs(task?: VideoTask, receipt?: Creation) {
  if (receipt) return receipt.kind === 'video' ? receipt.files.output : [];
  return task?.job.status !== 'completed' && task?.checkpoint?.phase === 'downloading'
    ? task.checkpoint.files
    : [];
}

export function describeTask(
  t: Translate,
  format: LocaleFormat,
  task?: VideoTask,
  receipt?: Creation,
) {
  const phase = taskState(task, receipt);
  const status = t(`videoStudio.state.${phase}`);
  const checkpoint = task?.checkpoint;
  if (phase === 'running' && checkpoint?.phase === 'polling' && checkpoint.progress !== undefined)
    return [status, format.percent(checkpoint.progress / 100, { maximumFractionDigits: 1 })].join(
      ' · ',
    );
  if ((phase === 'downloading' || phase === 'partial') && checkpoint?.phase === 'downloading')
    return [
      status,
      format.number(checkpoint.files.length) + ' / ' + format.number(checkpoint.count),
    ].join(' · ');
  return status;
}
export function videoError(t: Translate, code?: string) {
  switch (code) {
    case 'VIDEO_INPUT_MISSING':
    case 'VIDEO_OUTPUT_MISSING':
      return t('filePreview.unavailable');
    case 'VIDEO_CLIENT_REQUIRED':
      return t('videoStudio.client');
    case 'VIDEO_SOURCE_DURATION':
      return t('videoStudio.sourceDuration');
    case 'VIDEO_INPUT_TOO_LARGE':
      return t('videoStudio.size');
    case 'VIDEO_INVALID_MEDIA':
      return t('videoStudio.invalidMedia');
    case 'VIDEO_ACCOUNT_CHANGED':
      return t('videoStudio.accountChanged');
    default:
      return t('videoStudio.reviewFailed');
  }
}
