import type { BackgroundReplyPhase } from './chatReply';
import type { PaintingActivityPhase } from './painting';

/** Omit the phase to check the master switch before requesting permission. */
export type GetTaskNotificationMode = (
  phase?: BackgroundReplyPhase | PaintingActivityPhase,
) => 'off' | 'silent' | 'sound';

export type ForegroundActivityAttention = {
  detail: string;
  phase: 'awaiting-approval' | 'awaiting-answer' | 'failed';
  title: string;
  url?: string;
};
