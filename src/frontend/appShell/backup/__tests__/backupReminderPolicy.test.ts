import { shouldShowBackupReminder } from '../backupReminderPolicy';

const initial = {
  sessionUserTurns: 49,
  totalUserTurns: 99,
  dismissedTurns: 0,
};

test('reminds at either threshold, preferring the active conversation', () => {
  expect(shouldShowBackupReminder(initial).shouldRemind).toBe(false);
  expect(shouldShowBackupReminder({ ...initial, sessionUserTurns: 50 })).toEqual({
    shouldRemind: true,
    reason: 'session',
    turnCount: 50,
  });
  expect(shouldShowBackupReminder({ ...initial, totalUserTurns: 100 })).toEqual({
    shouldRemind: true,
    reason: 'total',
    turnCount: 100,
  });
  expect(
    shouldShowBackupReminder({ ...initial, sessionUserTurns: 1200, totalUserTurns: 1300 }).reason,
  ).toBe('session');
});

test('waits for another hundred turns after dismissal or backup', () => {
  const base = { ...initial, sessionUserTurns: 50, dismissedTurns: 50 };
  expect(shouldShowBackupReminder({ ...base, totalUserTurns: 50 }).shouldRemind).toBe(false);
  expect(shouldShowBackupReminder({ ...base, totalUserTurns: 51 }).shouldRemind).toBe(false);
  expect(shouldShowBackupReminder({ ...base, totalUserTurns: 149 }).shouldRemind).toBe(false);
  expect(shouldShowBackupReminder({ ...base, totalUserTurns: 150 }).shouldRemind).toBe(true);
});

test('an empty backup preserves the first session milestone', () => {
  expect(
    shouldShowBackupReminder({ ...initial, sessionUserTurns: 50, totalUserTurns: 50 }).shouldRemind,
  ).toBe(true);
});

test('rechecks eligibility when deletion or restore lowers the total below the milestone', () => {
  const base = { ...initial, dismissedTurns: 200 };
  expect(shouldShowBackupReminder(base).shouldRemind).toBe(false);
  expect(shouldShowBackupReminder({ ...base, totalUserTurns: 100 }).shouldRemind).toBe(true);
});
