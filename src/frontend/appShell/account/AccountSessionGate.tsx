import { ScreenCover } from '@cherrystudio/ui/layout';
import { ContentState, useOverlayNavigation } from '@cherrystudio/ui/shell';
import {
  useGlobalSearchParams,
  usePathname,
  useRootNavigationState,
  useRouter,
  useSegments,
} from 'expo-router';
import {
  type PropsWithChildren,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import { setCurrentAccountRoute } from './accountNavigation';
import {
  accountSessionReturnTo,
  accountSignInHref,
  isAccountCallbackRoute,
  isAccountRoute,
} from './accountRoute';
import { useAccount } from './useAccount';

/** Covers refused data without unmounting its navigator, pages or unsent drafts. */
export function AccountSessionGate({ children }: PropsWithChildren) {
  const { state } = useAccount();
  const router = useRouter();
  const pathname = usePathname();
  const params = useGlobalSearchParams();
  const segments = useSegments();
  const needsSignIn = state.isEnterprise && state.needsSignIn;
  const returnTo = accountSessionReturnTo(pathname, params, segments);
  // Callback redemption repairs credentials; other pages wait until restoration settles.
  const covered =
    (state.isRestoringSession && !isAccountCallbackRoute(pathname)) ||
    (needsSignIn && !isAccountRoute(pathname));
  const shouldRedirect = needsSignIn && !state.isRestoringSession && !isAccountRoute(pathname);

  useLayoutEffect(() => {
    setCurrentAccountRoute({ pathname, returnTo });
  }, [pathname, returnTo]);

  return (
    <>
      <ScreenCover covered={covered} fallback={<ContentState.Loading />}>
        {children}
      </ScreenCover>
      {shouldRedirect ? (
        <AccountSignInRedirector
          isBusy={state.isBusy}
          pathname={pathname}
          returnTo={returnTo}
          router={router}
        />
      ) : null}
    </>
  );
}

function AccountSignInRedirector({
  isBusy,
  pathname,
  returnTo,
  router,
}: {
  isBusy: boolean;
  pathname: string;
  returnTo: ReturnType<typeof accountSessionReturnTo>;
  router: ReturnType<typeof useRouter>;
}) {
  const navigation = useRootNavigationState();
  // Sheets and dialogs render in portals above this cover, so they must close before login opens.
  const overlays = useOverlayNavigation();
  const overlaysDismissible = useSyncExternalStore(overlays.subscribe, overlays.canNavigate);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (
      !navigation?.key ||
      isBusy ||
      // A pending decision stays with the user; login opens once it has been answered.
      !overlaysDismissible
    )
      return;
    const controller = new AbortController();
    void overlays.prepareForNavigation(controller.signal).then((ready) => {
      if (controller.signal.aborted) return;
      if (ready) router.push(accountSignInHref(returnTo, { purpose: 'expired' }));
      // A surface opened during dismissal; close it on the next pass.
      else setAttempt((count) => count + 1);
    });
    return () => controller.abort();
  }, [attempt, isBusy, navigation?.key, overlays, overlaysDismissible, pathname, returnTo, router]);

  return null;
}
