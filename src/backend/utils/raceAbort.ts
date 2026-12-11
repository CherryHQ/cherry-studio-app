/**
 * Consumer-side cancellation: release the caller's wait when the signal aborts.
 *
 * The underlying work is NOT cancelled here — the abort is expected to reach it
 * through its own signal wiring — so a hung or frozen operation can no longer
 * pin the caller. The loser is consumed after the race settles, so its late
 * rejection never surfaces as an unhandled rejection, and the abort listener is
 * removed either way so long-lived signals do not accumulate one closure per
 * call.
 */
export function raceAbort<T>(
  operation: Promise<T> | T,
  signal: AbortSignal,
  getAbortReason: (signal: AbortSignal) => Error = abortReason,
): Promise<T> {
  const settled = Promise.resolve(operation);
  if (signal.aborted) {
    settled.catch(() => undefined);
    return Promise.reject(getAbortReason(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(getAbortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    // Attaching both handlers also consumes the loser's late rejection.
    settled.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('The operation was aborted.');
}
