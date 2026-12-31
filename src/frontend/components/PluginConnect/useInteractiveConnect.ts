import { useToast } from '@cherrystudio/ui/components';
import { clearInitialURL } from 'expo-linking';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Keyboard } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { useRefreshPluginConnections } from '@/frontend/hooks/plugin/useRefreshPluginConnections';
import { useClipboard } from '@/frontend/hooks/useClipboard';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useI18n } from '@/frontend/i18n';
import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import { openAuthBrowserSession, openInAppBrowser } from '@/frontend/utils/openExternalUrl';
import {
  getPluginErrorDiagnostic,
  PluginError,
  type PluginAuthorizationObservation,
  type PluginAuthorizationState,
  type PluginErrorReason,
} from '@/shared/contracts/plugins';
import type {
  PluginCatalogEntry,
  PluginConnection,
  PluginInteractiveMethod,
} from '@/shared/data/types/plugin';
import { createPluginCredentialsSchema } from '@/shared/utils/pluginCredentials';

import {
  getInteractiveConnectProgress,
  type InteractiveConnectOperation,
} from './interactiveConnectProgress';
import type { PluginConnectionTask } from './types';

/** Owns route observation, browser actions and form state; backend observers poll and complete. */
export function useInteractiveConnect(
  entry: PluginCatalogEntry,
  method: PluginInteractiveMethod,
  task?: PluginConnectionTask,
) {
  const plugins = useBackendModule('plugins');
  const { t } = useI18n();
  const router = useRouter();
  const copyToClipboard = useClipboard();
  const { toast } = useToast();
  const refresh = useRefreshPluginConnections();
  const [observation, setObservation] = useState<PluginAuthorizationObservation | null>(null);
  const latestObservation = useRef<PluginAuthorizationObservation | null>(null);
  const [actionError, setActionError] = useState<{
    reason: PluginErrorReason;
    diagnostic?: string;
  } | null>(null);
  const [operation, setOperation] = useState<InteractiveConnectOperation | null>(null);
  const acting = useRef(false);
  const [isChecking, setIsChecking] = useState(false);
  const [connection, setConnection] = useState<PluginConnection | null>(null);
  const foreground = useRef(false);
  const confirmed = useRef(false);
  const [existingApplication, setExistingApplication] = useState<{
    fields: Record<string, string>;
    invalid: Set<string>;
  } | null>(null);
  const finalization = useRef<Promise<void> | null>(null);
  const navigated = useRef(false);
  const focus = useRef<AbortController | null>(null);
  const browserSession = useRef<{
    attemptId: string;
    stage: string;
    sawWaiting: boolean;
    retainedError: PluginErrorReason | undefined;
    controller: AbortController;
  } | null>(null);
  const name = t(`plugins.catalog.${entry.id}.name`);
  const applicationFields = method.applicationFields;

  const finalize = useCommittedCallback(async () => {
    if (method.interaction === 'polling') {
      browserSession.current?.controller.abort();
    }
    // The grant is already saved; a cache refresh failure belongs to the destination page.
    await refresh().catch(() => {});
  });
  const returnToDetail = useCommittedCallback(() => {
    if (task) return task.connected();
    toast.show({ label: t('plugins.connectSuccess', { name }), variant: 'success' });
    router.dismissTo({ pathname: '/plugins/[pluginId]', params: { pluginId: entry.id } });
  });
  const finishWhenForeground = useCallback(() => {
    if (!confirmed.current || !foreground.current || navigated.current) return;
    // Cache refresh and browser dismissal finish once, even if the route loses focus.
    finalization.current ??= finalize();
    void finalization.current.then(() => {
      if (!foreground.current || navigated.current) return;
      navigated.current = true;
      returnToDetail();
    });
  }, [finalize, returnToDetail]);

  useFocusEffect(
    useCallback(() => {
      const focusController = new AbortController();
      focus.current = focusController;
      let detach: (() => void) | null = null;
      const attach = () => {
        foreground.current = true;
        detach ??= plugins.authorization.observe(entry.id, method.id, (next) => {
          latestObservation.current = next;
          setObservation(next);
          const activeSession = browserSession.current;
          if (method.interaction === 'polling' && activeSession) {
            if (!next.error) {
              activeSession.retainedError = undefined;
            }
            const hasNewError = Boolean(next.error && next.error !== activeSession.retainedError);
            if (next.connection || hasNewError) {
              activeSession.controller.abort();
            } else if (
              next.state.status === 'waiting' &&
              next.state.attemptId === activeSession.attemptId
            ) {
              activeSession.sawWaiting = true;
            } else {
              const sameAttemptExitedWaiting =
                'attemptId' in next.state &&
                next.state.attemptId === activeSession.attemptId &&
                next.state.status !== 'waiting';
              const registrationCompleted =
                activeSession.stage === 'registration' && next.state.status === 'application-ready';
              const observedExitAfterWaiting =
                activeSession.sawWaiting &&
                (next.state.status !== 'waiting' ||
                  next.state.attemptId !== activeSession.attemptId);
              if (sameAttemptExitedWaiting || registrationCompleted || observedExitAfterWaiting) {
                activeSession.controller.abort();
              }
            }
          }
          if (next.connection) {
            setConnection(next.connection);
            confirmed.current = true;
            finishWhenForeground();
          }
          if (!next.busy) setIsChecking(false);
        });
        finishWhenForeground();
      };
      const release = () => {
        foreground.current = false;
        detach?.();
        detach = null;
      };
      if (getAppState() === 'active') attach();
      const listener = observeAppLifecycle({
        onChange: (status) => (status === 'active' ? attach() : release()),
      });
      return () => {
        if (focus.current === focusController) focus.current = null;
        focusController.abort();
        listener.remove();
        release();
        if (method.interaction === 'polling') {
          browserSession.current?.controller.abort();
        }
      };
    }, [plugins, entry.id, method.id, method.interaction, finishWhenForeground]),
  );

  async function openConfirmation(state: PluginAuthorizationState) {
    if (state.status !== 'waiting' && state.status !== 'callback') return;
    if (!focus.current || focus.current.signal.aborted) return;
    if (browserSession.current) return;
    const controller = new AbortController();
    browserSession.current = {
      attemptId: state.attemptId,
      stage: state.stage,
      sawWaiting: false,
      retainedError: latestObservation.current?.error,
      controller,
    };
    try {
      if (state.status === 'waiting' && state.verificationAction === 'copy') {
        const result = await copyToClipboard(state.verificationUrl, {
          success: t('plugins.authorization.linkCopied'),
        });
        if (result.status === 'failed') throw result.error;
        return;
      }
      if (state.status === 'callback') {
        const result = await openAuthBrowserSession(state.authorizationUrl, state.redirectUrl);
        if (task && (!focus.current || focus.current.signal.aborted)) {
          await plugins.authorization.cancel(entry.id, method.id, state.attemptId);
          return;
        }
        if (result.type === 'success') {
          clearInitialURL();
          await act('receiving', () =>
            plugins.authorization.receiveCallback(entry.id, method.id, state.attemptId, result.url),
          );
        } else {
          // Closing the browser is an explicit cancellation; the previous grant is untouched.
          await plugins.authorization.cancel(entry.id, method.id, state.attemptId);
        }
        return;
      }
      plugins.authorization.check(entry.id, method.id);
      // Android may resolve immediately; iOS resolves on close (including `cancel`
      // after successful approval). Neither result is proof of success or denial.
      const result = await openInAppBrowser(state.verificationUrl, {
        signal: controller.signal,
        fallbackToSystemBrowser: true,
      });
      if (result?.type === 'locked' && !controller.signal.aborted) {
        throw new PluginError('request', 'In-app browser is currently busy.');
      }
    } catch (error) {
      setActionError({
        reason: error instanceof PluginError ? error.reason : 'request',
        diagnostic: getPluginErrorDiagnostic(error, 'open-confirmation'),
      });
    } finally {
      if (browserSession.current?.controller === controller) browserSession.current = null;
      plugins.authorization.check(entry.id, method.id);
    }
  }

  async function act(
    phase: InteractiveConnectOperation,
    action: () => Promise<PluginAuthorizationState | void>,
  ) {
    if (acting.current) return;
    acting.current = true;
    setOperation(phase);
    setActionError(null);
    try {
      if (task && phase !== 'cancelling') await task.check();
      task?.signal.throwIfAborted();
      const next = await action();
      if (next) {
        // Publish the resulting state with the end of the action, not a frame later via observation.
        setObservation((previous) => ({ ...previous, state: next, busy: previous?.busy ?? false }));
      }
      return next;
    } catch (error) {
      setActionError({
        reason: error instanceof PluginError ? error.reason : 'request',
        diagnostic: getPluginErrorDiagnostic(error, phase),
      });
      return undefined;
    } finally {
      acting.current = false;
      setOperation(null);
    }
  }

  const begin = async (restart = false) => {
    const focusSignal = focus.current?.signal;
    if (!focusSignal || focusSignal.aborted) return;
    const next = await act('starting', async () => {
      if (restart) await plugins.authorization.cancel(entry.id, method.id);
      return plugins.authorization.begin(entry.id, method.id, task?.signal);
    });
    if (next && !focusSignal.aborted && !task?.signal.aborted) void openConfirmation(next);
  };

  const submitExistingApplication = async () => {
    const focusSignal = focus.current?.signal;
    if (!focusSignal || focusSignal.aborted) return;
    const next = await act('starting', async () => {
      if (!existingApplication || !applicationFields) return;
      const parsed = createPluginCredentialsSchema(applicationFields).safeParse(
        existingApplication.fields,
      );
      if (!parsed.success) {
        setExistingApplication({
          ...existingApplication,
          invalid: new Set(parsed.error.issues.map((issue) => String(issue.path[0]))),
        });
        return;
      }
      Keyboard.dismiss();
      // Keep credentials out of route parameters and query caches.
      await plugins.authorization.useApplication(entry.id, method.id, parsed.data);
      setExistingApplication(null);
      return plugins.authorization.begin(entry.id, method.id, task?.signal);
    });
    if (next && !focusSignal.aborted && !task?.signal.aborted) void openConfirmation(next);
  };

  const state = observation?.state ?? null;
  const error = actionError?.reason ?? observation?.error ?? null;
  const diagnostic = actionError ? actionError.diagnostic : observation?.diagnostic;
  const progress = getInteractiveConnectProgress({
    state,
    connected: connection !== null,
    operation,
    checking: isChecking,
    error,
  });
  const isBusy = progress !== null;
  return {
    state,
    progress,
    isBusy,
    error,
    diagnostic,
    existingApplication,
    setExistingApplication,
    begin,
    submitExistingApplication,
    openConfirmation,
    check: () => {
      if (isBusy) return;
      setActionError(null);
      setIsChecking(true);
      plugins.authorization.check(entry.id, method.id);
    },
    cancel: () => act('cancelling', () => plugins.authorization.cancel(entry.id, method.id)),
    confirm: () =>
      state?.status === 'review' &&
      act('confirming', () => plugins.authorization.confirm(entry.id, method.id, state.attemptId)),
    resetApplication: () =>
      act('starting', () => plugins.authorization.resetApplication(entry.id, method.id)),
  };
}
