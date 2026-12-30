import type { PreferenceMappedValues } from '@/shared/data/preference';

import type { BackgroundReplyPhase } from './chatReply';
import type { PaintingActivityPhase } from './painting';

export const REPLY_NOTIFICATION_PREFERENCES = {
  enabled: 'chat.notifications.enabled',
  completion: 'chat.completion_notifications.enabled',
  decisions: 'chat.decision_notifications.enabled',
  failure: 'chat.failure_notifications.enabled',
} as const;

/** iOS audio guidance only waits for permission when a reply can request it. */
export function hasEnabledReplyNotifications(
  settings: PreferenceMappedValues<typeof REPLY_NOTIFICATION_PREFERENCES>,
): boolean {
  return settings.enabled && (settings.completion || settings.decisions || settings.failure);
}

/** Omitting the phase applies just the master and sound preferences. */
export type GetTaskNotificationMode = (
  phase?: BackgroundReplyPhase | PaintingActivityPhase,
) => 'off' | 'silent' | 'sound';

export type ForegroundActivityAttention = {
  detail: string;
  phase: 'awaiting-approval' | 'awaiting-answer' | 'failed';
  title: string;
  url?: string;
};
