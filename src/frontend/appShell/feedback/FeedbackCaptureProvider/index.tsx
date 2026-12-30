import { useOverlayNavigation } from '@cherrystudio/ui/shell';
import { usePathname, useRouter } from 'expo-router';
import {
  createContext,
  useCallback,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
  type RefObject,
} from 'react';

import { DiagnosisSheet } from '@/frontend/appShell/diagnosis';
import { usePrivacyConsentPending } from '@/frontend/appShell/privacy';
import { usePreference } from '@/frontend/data/hooks';
import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type { DiagnosticFeedbackContext } from '@/shared/contracts/diagnostics';
import type { DiagnosticFeedbackSummary } from '@/shared/contracts/diagnosticSession';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { canCaptureFeedbackRoute } from '../feedbackCapturePolicy';
import { feedbackFeatureForRoute, type FeedbackContextInput } from '../feedbackContext';
import { removeFeedbackScreenshot, type FeedbackScreenshot } from '../feedbackScreenshot';
import { useShakeFeedback } from '../useShakeFeedback';

const logger = loggerService.withContext('FeedbackCapture');
const FEEDBACK_ROUTE = '/settings/about/feedback/new';
const isFeedbackWorkflow = (path: string) => path === FEEDBACK_ROUTE;
type FeedbackOptions = {
  destination?: 'feedback' | 'diagnosis';
  diagnosis?: DiagnosticFeedbackSummary;
};
type FeedbackHandoff = {
  context: DiagnosticFeedbackContext;
  controller?: AbortController;
  navigated: boolean;
  routeGeneration: number;
};
type FeedbackRoute = {
  pathname: string;
  generation: number;
  router: ReturnType<typeof useRouter>;
  prepareForNavigation: ReturnType<typeof useOverlayNavigation>['prepareForNavigation'];
  canNavigate: ReturnType<typeof useOverlayNavigation>['canNavigate'];
  diagnosisOpen: boolean;
};
type FeedbackSource = { route: string; read: () => FeedbackContextInput };

const FeedbackCaptureContext = createContext<{
  screenshot?: FeedbackScreenshot;
  captureFailed: boolean;
  context?: DiagnosticFeedbackContext;
  diagnosis?: DiagnosticFeedbackSummary;
} | null>(null);

const FeedbackActionsContext = createContext<{
  openFeedback: (context: FeedbackContextInput, options?: FeedbackOptions) => Promise<void>;
  registerSource: (route: string, read: () => FeedbackContextInput) => () => void;
} | null>(null);

/** App-wide capture owns temporary pixels; the feedback page owns editing and submission. */
export function FeedbackCaptureProvider({ children }: PropsWithChildren) {
  const router = useRouter();
  const { prepareForNavigation, canNavigate } = useOverlayNavigation();
  const consentPending = usePrivacyConsentPending();
  const [isShakeEnabled] = usePreference('app.feedback.shake_enabled');
  const [screenshot, setScreenshot] = useState<FeedbackScreenshot>();
  const [captureFailed, setCaptureFailed] = useState(false);
  const [context, setContext] = useState<DiagnosticFeedbackContext>();
  const [diagnosis, setDiagnosis] = useState<DiagnosticFeedbackSummary>();
  const [diagnosisOpen, setDiagnosisOpen] = useState(false);
  const source = useRef<FeedbackSource>(undefined);
  const handoff = useRef<FeedbackHandoff>(undefined);
  const latest = useRef<FeedbackRoute>({
    pathname: '',
    generation: 0,
    router,
    prepareForNavigation,
    canNavigate,
    diagnosisOpen,
  });
  // Track a published handoff even when it only contains diagnostic context.
  // Ordinary tab changes must not queue resets for an idle provider.
  const owned = useRef<{ screenshot: FeedbackScreenshot | undefined }>(undefined);
  useLayoutEffect(() => {
    latest.current = {
      ...latest.current,
      router,
      prepareForNavigation,
      canNavigate,
      diagnosisOpen,
    };
  });
  const clearScreenshot = useCallback(() => {
    if (owned.current?.screenshot) removeFeedbackScreenshot(owned.current.screenshot);
    owned.current = undefined;
    setScreenshot(undefined);
    setCaptureFailed(false);
  }, []);
  const clearContext = useCallback(() => {
    setContext(undefined);
    setDiagnosis(undefined);
  }, []);
  const clearFeedback = useCallback(() => {
    if (!owned.current) return;
    setDiagnosisOpen(false);
    clearScreenshot();
    clearContext();
  }, [clearScreenshot, clearContext]);
  const registerSource = useCallback((route: string, read: () => FeedbackContextInput) => {
    const registered = { route, read };
    source.current = registered;
    return () => {
      if (source.current === registered) source.current = undefined;
    };
  }, []);

  const openFeedback = useCallback(
    async (input: FeedbackContextInput, options?: FeedbackOptions) => {
      const current = latest.current;
      const openDiagnosis = options?.destination === 'diagnosis';
      if (
        handoff.current ||
        (openDiagnosis ? current.diagnosisOpen : current.pathname === FEEDBACK_ROUTE) ||
        getAppState() !== 'active' ||
        !current.canNavigate()
      )
        return;
      const controller = new AbortController();
      const captured: DiagnosticFeedbackContext = {
        ...input,
        entry: 'error',
        capturedAt: new Date().toISOString(),
      };
      const pending: FeedbackHandoff = {
        context: captured,
        controller,
        navigated: false,
        routeGeneration: current.generation,
      };
      handoff.current = pending;
      try {
        const ready = await current.prepareForNavigation(controller.signal);
        if (
          !ready ||
          controller.signal.aborted ||
          pending.routeGeneration !== latest.current.generation ||
          getAppState() !== 'active'
        )
          return;
        clearScreenshot();
        owned.current = { screenshot: undefined };
        setContext(captured);
        setDiagnosis(options?.diagnosis);
        if (openDiagnosis) setDiagnosisOpen(true);
        else {
          setDiagnosisOpen(false);
          pending.navigated = true;
          current.router.push(FEEDBACK_ROUTE);
        }
      } catch (error) {
        pending.navigated = false;
        logger.warn('Failed to open feedback', { error });
      } finally {
        if (handoff.current === pending && !pending.navigated) handoff.current = undefined;
      }
    },
    [clearScreenshot],
  );

  useEffect(
    () => () => {
      if (owned.current?.screenshot) removeFeedbackScreenshot(owned.current.screenshot);
      owned.current = undefined;
      handoff.current?.controller?.abort();
    },
    [],
  );

  useEffect(() => {
    const subscription = observeAppLifecycle({
      onInactive: () => handoff.current?.controller?.abort(),
    });
    return () => subscription.remove();
  }, []);

  const onCaptured = useCallback(
    (image: FeedbackScreenshot | undefined, captureScreenshot: boolean) => {
      const pending = handoff.current;
      const current = latest.current;
      if (!pending || pending.routeGeneration !== current.generation) {
        if (image) removeFeedbackScreenshot(image);
        return;
      }
      clearScreenshot();
      owned.current = { screenshot: image };
      setScreenshot(image);
      setCaptureFailed(captureScreenshot && !image);
      setContext(pending.context);
      pending.navigated = true;
      current.router.push(FEEDBACK_ROUTE);
    },
    [clearScreenshot],
  );

  const value = useMemo(
    () => ({ screenshot, captureFailed, context, diagnosis }),
    [screenshot, captureFailed, context, diagnosis],
  );
  const actions = useMemo(() => ({ openFeedback, registerSource }), [openFeedback, registerSource]);
  return (
    <FeedbackActionsContext value={actions}>
      <FeedbackCaptureContext value={value}>
        <FeedbackRouteObserver
          enabled={isShakeEnabled && !consentPending && !diagnosisOpen}
          latest={latest}
          source={source}
          handoff={handoff}
          clearFeedback={clearFeedback}
          onCaptured={onCaptured}
        />
        {children}
        {diagnosisOpen && context ? (
          <DiagnosisSheet
            context={context}
            onClose={() => {
              setDiagnosisOpen(false);
              if (!handoff.current) clearContext();
            }}
            onFeedback={(summary) => {
              void openFeedback(context, { diagnosis: summary });
            }}
          />
        ) : null}
      </FeedbackCaptureContext>
    </FeedbackActionsContext>
  );
}

function FeedbackRouteObserver({
  enabled,
  latest,
  source,
  handoff,
  clearFeedback,
  onCaptured,
}: {
  enabled: boolean;
  latest: RefObject<FeedbackRoute>;
  source: RefObject<FeedbackSource | undefined>;
  handoff: RefObject<FeedbackHandoff | undefined>;
  clearFeedback: () => void;
  onCaptured: (image: FeedbackScreenshot | undefined, captureScreenshot: boolean) => void;
}) {
  const pathname = usePathname();
  const captureScreenshot = canCaptureFeedbackRoute(pathname);
  useLayoutEffect(() => {
    const previous = latest.current;
    if (previous.pathname === pathname) return;
    latest.current = { ...previous, pathname, generation: previous.generation + 1 };
    const pending = handoff.current;
    handoff.current = undefined;
    pending?.controller?.abort();
    if (previous.pathname && (!isFeedbackWorkflow(pathname) || !pending?.navigated)) {
      clearFeedback();
    }
  }, [clearFeedback, handoff, latest, pathname]);

  useShakeFeedback({
    enabled: enabled && !isFeedbackWorkflow(pathname) && !pathname.startsWith('/onboarding'),
    route: pathname,
    prepareForNavigation: (signal) => latest.current.prepareForNavigation(signal),
    canStart: () => !handoff.current && latest.current.canNavigate(),
    captureScreenshot,
    onCaptureStarted: () => {
      const input =
        source.current?.route === pathname
          ? source.current.read()
          : { feature: feedbackFeatureForRoute(pathname) };
      const pending: FeedbackHandoff = {
        context: { ...input, entry: 'shake', capturedAt: new Date().toISOString() },
        navigated: false,
        routeGeneration: latest.current.generation,
      };
      handoff.current = pending;
      return () => {
        if (handoff.current === pending && !pending.navigated) handoff.current = undefined;
      };
    },
    onCaptured: (image) => onCaptured(image, captureScreenshot),
  });
  return null;
}

export function useFeedbackActions() {
  const value = use(FeedbackActionsContext);
  if (!value) throw new Error('FeedbackCaptureProvider is missing');
  return value;
}

export function useFeedbackCapture() {
  const value = use(FeedbackCaptureContext);
  if (!value) throw new Error('FeedbackCaptureProvider is missing');
  return value;
}
