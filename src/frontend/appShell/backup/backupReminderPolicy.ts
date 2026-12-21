import type { BackupTurnStats } from '@/shared/data/api/schemas/agentSessionMessages';

const SESSION_BACKUP_REMINDER_THRESHOLD = 50;
const TOTAL_BACKUP_REMINDER_THRESHOLD = 100;
const REMINDER_STEP_TURNS = 100;

export function shouldShowBackupReminder({
  sessionUserTurns,
  totalUserTurns,
  dismissedTurns,
}: BackupTurnStats & { dismissedTurns: number }) {
  const session = sessionUserTurns >= SESSION_BACKUP_REMINDER_THRESHOLD;
  const eligible = session || totalUserTurns >= TOTAL_BACKUP_REMINDER_THRESHOLD;
  const added = totalUserTurns - dismissedTurns;
  // Deleting or restoring sessions can put the old milestone beyond the current total.
  const due = dismissedTurns === 0 || added < 0 || added >= REMINDER_STEP_TURNS;
  if (!eligible || !due) return { shouldRemind: false, reason: null, turnCount: 0 } as const;
  return {
    shouldRemind: true,
    reason: session ? 'session' : 'total',
    turnCount: session ? sessionUserTurns : totalUserTurns,
  } as const;
}
