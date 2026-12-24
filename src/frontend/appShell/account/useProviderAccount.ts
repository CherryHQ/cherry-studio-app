import { useToast } from '@cherrystudio/ui/components';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { setStringAsync } from 'expo-clipboard';
import { clearInitialURL } from 'expo-linking';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Linking } from 'react-native';

import { queryKeys, useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { openAuthBrowserSession, openInAppBrowser } from '@/frontend/utils/openExternalUrl';
import {
  ProviderAccountError,
  type ProviderAccountErrorReason,
  type ProviderAccountsModule,
  type ProviderAccountStatus,
  type ProviderSignInEvent,
  type ProviderSignInPrompt,
} from '@/shared/contracts';

export async function refreshAccountProvider(
  queryClient: QueryClient,
  accounts: ProviderAccountsModule,
  providerId: string,
) {
  const status = await accounts.getStatus(providerId);
  queryClient.setQueryData(queryKeys.providers.account(providerId), status);
  return status;
}

export function useProviderAccount(
  providerId: string,
  onStatusChange: ((status: ProviderAccountStatus) => void) | undefined,
  onBusyChange: (busy: boolean) => void,
  interactive = false,
) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const accounts = useBackendModule('providers').accounts;
  const queryClient = useQueryClient();
  const [error, setError] = useState<ProviderAccountErrorReason | null>(null);
  const {
    run: runRefresh,
    cancel: cancelRefresh,
    isRunning: refreshing,
  } = useAsyncAction({ mode: 'replace', resetKey: providerId });
  const { run, abort, getState, isRunning: busy } = useAsyncAction({ resetKey: providerId });
  const { run: openBrowser, cancel: closeBrowser } = useAsyncAction({ resetKey: providerId });
  const promptAnswer = useRef<((value: string) => void) | null>(null);
  const [loginEvent, setLoginEvent] = useState<ProviderSignInEvent | null>(null);
  const [loginPrompt, setLoginPrompt] = useState<ProviderSignInPrompt | null>(null);
  const beginBusy = useEffectEvent(() => {
    // The initiating editor owns both transitions, even if sign-in reconfigures it.
    onBusyChange(true);
    return () => onBusyChange(false);
  });
  useEffect(() => {
    if (busy) return beginBusy();
  }, [busy, providerId]);
  const status = useQuery({
    queryKey: queryKeys.providers.account(providerId),
    queryFn: () => accounts.getStatus(providerId),
    retry: false,
    staleTime: Infinity,
  });
  const refresh = useCallback(async () => {
    await runRefresh(async ({ isCurrent }) => {
      try {
        const next = await accounts.refresh(providerId);
        if (!isCurrent()) return;
        queryClient.setQueryData(queryKeys.providers.account(providerId), next);
        setError(null);
      } catch (error) {
        if (!isCurrent()) return;
        setError(error instanceof ProviderAccountError ? error.reason : 'request');
        // An expired/revoked grant changes the stored status even when the request failed.
        await accounts
          .getStatus(providerId)
          .then((next) => {
            if (isCurrent())
              queryClient.setQueryData(queryKeys.providers.account(providerId), next);
          })
          .catch(() => undefined);
      }
    });
  }, [accounts, providerId, queryClient, runRefresh]);

  useFocusEffect(
    useCallback(() => {
      if (getState().status === 'idle') void refresh();
    }, [refresh, getState]),
  );
  async function act(action: (signal: AbortSignal) => Promise<void>) {
    await run(async ({ signal, isCurrent }) => {
      cancelRefresh();
      setError(null);
      Keyboard.dismiss();
      try {
        await action(signal);
        // Account state is shared. Only the editor callback is scoped to this run.
        const confirmed = await refreshAccountProvider(queryClient, accounts, providerId);
        if (isCurrent()) onStatusChange?.(confirmed);
      } catch (error) {
        const reason = error instanceof ProviderAccountError ? error.reason : 'request';
        if (isCurrent() && reason !== 'cancelled') setError(reason);
      }
    });
  }

  const login = (mode: 'default' | 'enterprise' = 'default') =>
    act(async (loginSignal) => {
      if (interactive) {
        const attempt = getState();
        setLoginEvent({ type: 'progress' });
        try {
          await accounts.signIn(providerId, {
            signal: loginSignal,
            notify: (event) => {
              if (!loginSignal.aborted) setLoginEvent(event);
            },
            prompt: async (prompt) => {
              // Ordinary Copilot accounts use github.com without an extra input step.
              if (prompt.type === 'enterprise-domain' && mode === 'default') return '';
              return new Promise<string>((resolve, reject) => {
                const signal = prompt.signal ?? loginSignal;
                const clear = () => {
                  signal.removeEventListener('abort', abort);
                  promptAnswer.current = null;
                  setLoginPrompt(null);
                };
                const abort = () => {
                  clear();
                  reject(new ProviderAccountError('cancelled'));
                };
                if (signal.aborted) {
                  abort();
                  return;
                }
                signal.addEventListener('abort', abort, { once: true });
                promptAnswer.current = (value) => {
                  clear();
                  resolve(value);
                };
                setLoginPrompt(prompt);
              });
            },
          });
        } finally {
          if (getState() === attempt) {
            closeBrowser();
            promptAnswer.current = null;
            setLoginPrompt(null);
            setLoginEvent(null);
          }
        }
        return;
      }
      const attempt = await accounts.begin(providerId);
      try {
        loginSignal.throwIfAborted();
        const result = await openAuthBrowserSession(attempt.authorizationUrl, attempt.redirectUrl);
        if (result.type === 'success') {
          clearInitialURL();
          await accounts.receiveRedirect(result.url);
        }
      } finally {
        await accounts.cancel(attempt.attemptId);
      }
      if (!loginSignal.aborted) await refresh();
    });
  const logout = () =>
    act(async () => {
      await queryClient.cancelQueries({ queryKey: queryKeys.providers.account(providerId) });
      await accounts.logout(providerId);
    });

  return {
    busy,
    error: error ?? (status.isError ? 'storage' : null),
    login,
    loginEvent,
    loginPrompt,
    cancelLogin: () => {
      closeBrowser();
      abort();
    },
    answerPrompt: (value: string) => promptAnswer.current?.(value),
    copyLoginCode: async () => {
      if (loginEvent?.type !== 'device-code') return;
      try {
        await setStringAsync(loginEvent.code);
        toast.show({ label: t('settings.provider.account.deviceCodeCopied'), variant: 'success' });
      } catch {
        toast.show({
          label: t('settings.provider.account.deviceCodeCopyFailed'),
          variant: 'danger',
        });
      }
    },
    openLoginBrowser: async () => {
      if (loginEvent?.type !== 'device-code' && loginEvent?.type !== 'browser') return;
      const outcome = await openBrowser(async ({ signal }) => {
        if (loginEvent.type === 'browser') {
          // Manual-code flows need the system browser's editable address bar on iOS.
          await Linking.openURL(loginEvent.url);
          return;
        }
        return openInAppBrowser(loginEvent.url, { signal });
      });
      if (
        outcome.status === 'failed' ||
        (outcome.status === 'completed' && outcome.value?.type === 'locked')
      )
        setError('request');
    },
    logout,
    refresh,
    refreshing,
    status,
  };
}
