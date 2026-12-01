import { useNavigation, useRouter } from 'expo-router';
import { useEffect } from 'react';

import {
  cancelScheduledAppSearchFinish,
  finishAppSearchSession,
  getAppSearchSession,
  scheduleAppSearchFinish,
} from './appSearchSession';

type AppSearchNavigation = {
  addListener: (
    event: 'transitionEnd',
    listener: (event: { data: { closing: boolean } }) => void,
  ) => () => void;
};

/** Keeps the session available through the closing transition before delivering its result. */
export function useAppSearchRoute(searchSessionId: string | undefined) {
  const session = getAppSearchSession(searchSessionId);
  const router = useRouter();
  const navigation = useNavigation<AppSearchNavigation>();
  useEffect(() => {
    if (!searchSessionId || !session) {
      if (router.canGoBack()) router.back();
      else router.replace('/');
      return;
    }
    cancelScheduledAppSearchFinish(searchSessionId);
    const unsubscribe = navigation.addListener('transitionEnd', (event) => {
      if (event.data.closing) finishAppSearchSession(searchSessionId);
    });
    return () => {
      unsubscribe();
      scheduleAppSearchFinish(searchSessionId);
    };
  }, [navigation, router, searchSessionId, session]);
  return session;
}
