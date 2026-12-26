import { clearInitialURL, getLinkingURL, useLinkingURL } from 'expo-linking';
import { type Href, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import { usePreference } from '@/frontend/data';
import { AccountError } from '@/shared/contracts/account';

import { getAccountReturnTo } from './accountNavigation';
import { accountSignInHref } from './accountRoute';
import { useAccount } from './useAccount';
import { useAccountErrorReporter } from './useAccountErrorReporter';

/** Browser and cold-start completions end at the same profile-scoped entry target. */
export function useAccountCallback() {
  const url = useLinkingURL();
  const { account } = useAccount();
  const router = useRouter();
  const reportError = useAccountErrorReporter('AccountCallback');
  const [onboarding] = usePreference('app.onboarding.status');
  const [returnTo] = useState(() =>
    getAccountReturnTo(
      onboarding !== 'unseen' && onboarding !== 'completed' && onboarding !== 'skipped'
        ? '/onboarding'
        : '/settings/profile',
    ),
  );
  const completion = useRef<{ url: string; result: Promise<boolean> } | null>(null);

  useEffect(() => {
    function receive(link: string) {
      // Clear only this callback before activation. A newer link may already be waiting.
      if (getLinkingURL() === link) clearInitialURL();
      const callback = { url: link, result: account.receiveRedirect(link) };
      completion.current = callback;
      return callback;
    }

    const current = completion.current ?? (url && receive(url));
    if (!current) return;
    let active = true;
    // A second link can arrive while the SDK is reading the first attempt from storage.
    // Only the account owner can tell us that the first link left the active attempt intact.
    const result = current.result.catch((error: unknown) => {
      if (
        active &&
        error instanceof AccountError &&
        error.code === 'staleCallback' &&
        url &&
        url !== current.url &&
        url.split(/[?#]/, 1)[0] === current.url.split(/[?#]/, 1)[0]
      ) {
        return receive(url).result;
      }
      throw error;
    });
    void result.then(
      (stayed) => {
        if (active && stayed) router.dismissTo(returnTo as Href);
      },
      (error: unknown) => {
        if (!active) return;
        reportError(error, 'account.callback');
        const state = account.getState();
        router.dismissTo(
          state.isEnterprise && state.needsSignIn
            ? accountSignInHref(returnTo, { purpose: 'expired' })
            : (returnTo as Href),
        );
      },
    );
    return () => {
      active = false;
    };
  }, [url, account, router, reportError, returnTo]);
}
