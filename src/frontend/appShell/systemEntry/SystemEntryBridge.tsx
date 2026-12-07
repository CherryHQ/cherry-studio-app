import { useToast } from '@cherrystudio/ui/shell';
import { usePathname, useRootNavigationState, useRouter } from 'expo-router';
import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';

import { isAccountRoute, useAccount } from '@/frontend/appShell/account';
import { chatHref, createChatComposerHandoff } from '@/frontend/appShell/navigation/chat';
import {
  type ComposerInitialAttachment,
  isComposerImageMediaType,
} from '@/frontend/components/Composer/utils/composerAttachments';
import { useBackendModule } from '@/frontend/data';
import type { PendingSystemShare, SystemSharedFile } from '@/shared/contracts';

import { useSystemEntryClaims } from './useSystemEntryClaims';

type ShareDestination = { kind: 'draft'; agentId: string } | { kind: 'session'; sessionId: string };

const SystemShareContext = createContext<{
  isPending: boolean;
  startupShareCheck: ReturnType<typeof useSystemEntryClaims>;
  cancel(): void;
  select(destination: ShareDestination): void;
} | null>(null);

export function useSystemShareDestination() {
  const context = use(SystemShareContext);
  if (!context) throw new Error('SystemEntryBridge is required');
  return context;
}

/** Owns the unsent share while a separate route chooses its destination. */
export function SystemEntryBridge({ children }: PropsWithChildren) {
  const module = useBackendModule('systemEntry');
  const router = useRouter();
  const pathname = usePathname();
  const navigation = useRootNavigationState();
  const { state: account } = useAccount();
  const accountReady =
    !isAccountRoute(pathname) &&
    !account.isRestoringSession &&
    !(account.isEnterprise && account.needsSignIn);
  const { t } = useTranslation();
  const { toast } = useToast();
  const [pendingShare, setPendingShare] = useState<PendingSystemShare>();
  const [reclaimPaused, setReclaimPaused] = useState(false);
  // The phase prevents same-pass deliveries and double taps before React commits state.
  const phase = useRef<'idle' | 'choosing' | 'leaving'>('idle');
  const activeShareIdRef = useRef<string | undefined>(undefined);
  const settledIdRef = useRef<string | undefined>(undefined);
  const mountedRef = useRef(true);
  const hasEnteredDestination = useRef(false);
  const isDestination = pathname === '/share-destination';
  const isDestinationRef = useRef(isDestination);

  useEffect(() => {
    isDestinationRef.current = isDestination;
  }, [isDestination]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!reclaimPaused) return;
    const clearPause = () => setReclaimPaused(false);
    const stopPending = module.subscribePending(clearPause);
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') clearPause();
    });
    return () => {
      stopPending();
      foreground.remove();
    };
  }, [module, reclaimPaused]);

  useEffect(() => {
    if (isDestination) {
      hasEnteredDestination.current = true;
    } else if (hasEnteredDestination.current && accountReady) {
      hasEnteredDestination.current = false;
      phase.current = 'idle';
      if (activeShareIdRef.current === pendingShare?.id) {
        activeShareIdRef.current = undefined;
      }
      setPendingShare(undefined);
      if (pendingShare && settledIdRef.current !== pendingShare.id) {
        settledIdRef.current = pendingShare.id;
        void module.discard(pendingShare.id).catch(() => {});
      } else {
        settledIdRef.current = undefined;
      }
    }
  }, [accountReady, isDestination, module, pendingShare]);

  const deliver = (share: PendingSystemShare) => {
    if (!accountReady || !navigation?.key || phase.current !== 'idle' || isDestination)
      return false;
    phase.current = 'choosing';
    settledIdRef.current = undefined;
    activeShareIdRef.current = share.id;
    setReclaimPaused(false);
    setPendingShare(share);
    router.push('/share-destination');
    return true;
  };

  const select = useCallback(
    (destination: ShareDestination) => {
      if (!pendingShare || phase.current !== 'choosing') return;
      const targetShareId = pendingShare.id;
      phase.current = 'leaving';
      settledIdRef.current = targetShareId;
      void (async () => {
        try {
          const action = await module.accept(targetShareId);
          if (
            !mountedRef.current ||
            activeShareIdRef.current !== targetShareId ||
            !isDestinationRef.current
          ) {
            return;
          }
          const composerHandoff = createChatComposerHandoff({
            attachments: action.files.map(toShareAttachment),
            draft: action.text,
          });
          router.dismissTo(chatHref({ ...destination, composerHandoff }));
        } catch {
          if (!mountedRef.current || activeShareIdRef.current !== targetShareId) {
            return;
          }
          activeShareIdRef.current = undefined;
          hasEnteredDestination.current = false;
          phase.current = 'idle';
          settledIdRef.current = undefined;
          setReclaimPaused(true);
          setPendingShare(undefined);
          toast.show({ label: t('systemEntry.failed'), variant: 'danger' });
          if (isDestinationRef.current) {
            if (router.canGoBack()) router.back();
            else router.replace('/');
          }
        }
      })();
    },
    [module, pendingShare, router, t, toast],
  );

  const cancel = useCallback(() => {
    if (phase.current !== 'choosing') return;
    phase.current = 'leaving';
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);
  const startupShareCheck = useSystemEntryClaims({
    deliver,
    isReady: Boolean(
      accountReady && navigation?.key && !pendingShare && !isDestination && !reclaimPaused,
    ),
    module,
    onFailure: () => toast.show({ label: t('systemEntry.failed'), variant: 'danger' }),
  });
  const context = useMemo(
    () => ({ isPending: Boolean(pendingShare), startupShareCheck, select, cancel }),
    [pendingShare, startupShareCheck, select, cancel],
  );

  return <SystemShareContext value={context}>{children}</SystemShareContext>;
}

function toShareAttachment(file: SystemSharedFile): ComposerInitialAttachment {
  return {
    fileEntryId: file.fileEntryId,
    id: `file-entry:${file.fileEntryId}`,
    kind: isComposerImageMediaType(file.mediaType) ? 'image' : 'file',
    mediaType: file.mediaType,
    name: file.name,
    size: file.size,
    status: 'ready',
    uri: file.uri,
  };
}
