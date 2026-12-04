import { useStartupReadyAfterFrames } from '@/frontend/appShell/startup';
import i18n from '@/frontend/i18n';

import { RecoveryScreen } from './RecoveryScreen';

// Bootstrap initializes translations after a failure, but that can fail too.
// English is the catalog's source language.
const FALLBACK_COPY = {
  'common.retry': 'Retry',
  'recovery.startupFailed.description':
    'Something stopped the app from starting. Try again. If this keeps happening, close Cherry Studio completely and reopen it.',
  'recovery.startupFailed.title': "Cherry Studio couldn't start",
  'recovery.storageFull.description':
    'Your device ran out of storage while updating Cherry Studio. Free up some space and try again.',
  'recovery.storageFull.title': 'Not enough storage space',
  'enterprise.startupFailed.description':
    'The first visit needs a connection to load your organization’s configuration. Check your network and try again, or sign out.',
  'enterprise.startupFailed.title': "Couldn't reach your organization",
  'account.signOut': 'Sign out',
} as const;

function translate(key: keyof typeof FALLBACK_COPY) {
  return i18n.isInitialized ? i18n.t(key) : FALLBACK_COPY[key];
}

function isDiskFullError(error: Error | undefined): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== null && current !== undefined && !seen.has(current)) {
    seen.add(current);
    const message =
      current instanceof Error
        ? current.message
        : typeof current === 'string'
          ? current
          : undefined;
    if (message && /SQLITE_FULL|database or disk is full|ENOSPC/i.test(message)) {
      return true;
    }
    const code = typeof current === 'object' ? (current as { code?: unknown }).code : undefined;
    if (typeof code === 'string' && /SQLITE_FULL|ENOSPC/i.test(code)) {
      return true;
    }
    current = typeof current === 'object' ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}

/** Shown instead of the app when bootstrap fails, so a failed start never becomes a crash loop. */
export function StartupFailureScreen({
  error,
  onRetry,
  onSignOut,
}: {
  error?: Error;
  onRetry: () => void;
  /** Offered when an enterprise profile could not complete its first sync. */
  onSignOut?: () => void;
}) {
  // The startup cover waits for content to lay out; this screen is that content.
  const reportReady = useStartupReadyAfterFrames();
  const diskFull = !onSignOut && isDiskFullError(error);
  const titleKey = onSignOut
    ? 'enterprise.startupFailed.title'
    : diskFull
      ? 'recovery.storageFull.title'
      : 'recovery.startupFailed.title';
  const descriptionKey = onSignOut
    ? 'enterprise.startupFailed.description'
    : diskFull
      ? 'recovery.storageFull.description'
      : 'recovery.startupFailed.description';

  return (
    <RecoveryScreen
      description={translate(descriptionKey)}
      onLayout={reportReady}
      onRetry={onRetry}
      retryLabel={translate('common.retry')}
      secondaryAction={onSignOut && { label: translate('account.signOut'), onPress: onSignOut }}
      title={translate(titleKey)}
    />
  );
}
