import Constants from 'expo-constants';

let pendingReturn = false;
let pendingManualReturn = false;
type AmdBrowserVisit = { accountId: string; activating: boolean };
export type AmdBrowserSession = {
  visitId: number;
  signal: AbortSignal;
};

let nextVisitId = 0;
let activeVisit: { id: number; visit: AmdBrowserVisit; controller: AbortController } | undefined;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export const cloudAmdReturn = {
  getSnapshot: () => pendingReturn,
  getManualReturnSnapshot: () => pendingManualReturn,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  consume() {
    if (!pendingReturn) return false;
    pendingReturn = false;
    notify();
    return true;
  },
  markBrowserOpened(visit: AmdBrowserVisit): AmdBrowserSession {
    activeVisit?.controller.abort();
    const clearedManual = pendingManualReturn;
    pendingManualReturn = false;
    const visitId = ++nextVisitId;
    activeVisit = { id: visitId, visit, controller: new AbortController() };
    if (clearedManual) notify();
    return { visitId, signal: activeVisit.controller.signal };
  },
  markBrowserClosed(visitId: number) {
    if (!activeVisit || activeVisit.id !== visitId || pendingReturn) return;
    pendingManualReturn = true;
    notify();
  },
  consumeManualReturn() {
    if (!pendingManualReturn) return false;
    pendingManualReturn = false;
    notify();
    return true;
  },
  consumeBrowserOpen(visitId?: number) {
    if (!activeVisit || (visitId !== undefined && activeVisit.id !== visitId)) return undefined;
    const wasOpened = activeVisit.visit;
    activeVisit = undefined;
    return wasOpened;
  },
};

export function redirectCloudAmdSystemPath({ path, initial }: { path: string; initial: boolean }) {
  const configured = Constants.expoConfig?.scheme;
  const schemes = Array.isArray(configured) ? configured : [configured];
  if (!schemes.some((scheme) => scheme && path === `${scheme}://navigate/settings/provider`))
    return undefined;

  activeVisit?.controller.abort();
  pendingManualReturn = false;
  pendingReturn = true;
  notify();
  // A running app can keep the current chat and its draft mounted.
  return initial ? '/' : null;
}
