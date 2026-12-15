import { PageContainer } from '@cherrystudio/ui/layout';
import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import {
  type ComponentProps,
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';

import { SubscriptionSheet } from './SubscriptionSheet';
import {
  closeSubscriptionSheet,
  getSubscriptionSheetState,
  type SubscriptionSheetRequest,
  useSubscriptionSheetState,
} from './subscriptionSheetStore';

type SubscriptionPage = Omit<ComponentProps<typeof SubscriptionSheet>, 'onClose' | 'request'> & {
  request: SubscriptionSheetRequest;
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
    <SubscriptionSheet {...currentPage} onClose={goBack} />
  ) : (
    <PageContainer flex gutter="none" surface="background" />
  );
}
