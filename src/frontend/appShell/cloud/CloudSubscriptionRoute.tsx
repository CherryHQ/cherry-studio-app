import { PageContainer } from '@cherrystudio/ui/layout';
import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

import type { SubscriptionH5StorePrice } from './subscriptionH5Bridge';
import { SubscriptionH5Sheet } from './SubscriptionH5Sheet';
import { SubscriptionSheet, type SubscriptionSheetProps } from './SubscriptionSheet';
import {
  closeSubscriptionSheet,
  getSubscriptionSheetState,
  type SubscriptionSheetRequest,
  useSubscriptionSheetState,
} from './subscriptionSheetStore';

type SubscriptionPage = Omit<SubscriptionSheetProps, 'onClose' | 'request'> & {
  request: SubscriptionSheetRequest;
  isSignedIn?: boolean;
  h5Url?: string;
  storePriceByPlanId?: Readonly<Record<string, SubscriptionH5StorePrice>>;
};

type SubscriptionNavigation = {
  addListener: (event: 'beforeRemove', listener: () => void) => () => void;
  isFocused: () => boolean;
};

// The global billing host owns payment state and publishes the view for the matching route request.
let page: SubscriptionPage | undefined;
const listeners = new Set<() => void>();

export function publishSubscriptionPage(next: SubscriptionPage | undefined) {
  if (page === next) return;
  page = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getPage() {
  return page;
}

export function CloudSubscriptionRoute() {
  const router = useRouter();
  const navigation = useNavigation<SubscriptionNavigation>();
  const { request } = useSubscriptionSheetState();
  const currentPage = useSyncExternalStore(subscribe, getPage, getPage);
  const ownedRequest = useRef<SubscriptionSheetRequest | null>(null);
  const leaving = useRef(false);

  useLayoutEffect(() => {
    if (!leaving.current) ownedRequest.current = request;
  }, [request]);
  const closeRequest = useCallback(() => {
    if (ownedRequest.current && getSubscriptionSheetState().request === ownedRequest.current) {
      closeSubscriptionSheet();
    }
  }, []);
  useLayoutEffect(() => {
    const listener = navigation.addListener('beforeRemove', () => {
      leaving.current = true;
      closeRequest();
    });
    return () => {
      listener();
      closeRequest();
    };
  }, [closeRequest, navigation]);

  const goBack = useCallback(() => {
    if (leaving.current || !navigation.isFocused()) return;
    leaving.current = true;
    closeRequest();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [closeRequest, navigation, router]);

  useFocusEffect(
    useCallback(() => {
      if (!request) goBack();
    }, [goBack, request]),
  );

  return request && currentPage?.request === request ? (
    currentPage.h5Url && !currentPage.summary.isSubscribed ? (
      <SubscriptionH5Sheet
        {...currentPage}
        h5Url={currentPage.h5Url}
        isSignedIn={Boolean(currentPage.isSignedIn)}
        onClose={goBack}
      />
    ) : (
      <SubscriptionSheet {...currentPage} onClose={goBack} />
    )
  ) : (
    <PageContainer flex gutter="none" surface="background" />
  );
}
