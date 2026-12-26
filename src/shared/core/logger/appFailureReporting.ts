export type AppFailureContext = {
  module: string;
  operation: string;
};

export type AppFailureReporter = (error: Error, context: AppFailureContext) => void;

let activeReporter: AppFailureReporter | undefined;
let isReporting = false;

/**
 * Install the process-wide crash/safety-net reporter (owned by observability bootstrap).
 * Shared and backend modules depend only on this hook and never import Sentry directly.
 */
export function installAppFailureReporter(reporter: AppFailureReporter): () => void {
  activeReporter = reporter;
  return () => {
    if (activeReporter === reporter) activeReporter = undefined;
  };
}

/**
 * Explicitly report an unrecoverable or safety-net application failure to the installed crash
 * reporter. Ordinary business/network errors must stay in local diagnostic logs only.
 */
export function reportAppFailure(error: unknown, context: AppFailureContext): void {
  if (!activeReporter || isReporting) return;
  if (!(error instanceof Error) || !error.stack) return;
  isReporting = true;
  try {
    activeReporter(error, context);
  } catch {
    // Reporting must never break the operation or recursively report itself.
  } finally {
    isReporting = false;
  }
}
