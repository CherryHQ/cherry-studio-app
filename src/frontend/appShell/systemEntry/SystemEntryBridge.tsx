import { useToast } from '@cherrystudio/ui/shell';
import { usePathname, useRootNavigationState, useRouter } from 'expo-router';
import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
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
import type { PendingSystemShare, SystemEntryModule, SystemSharedFile } from '@/shared/contracts';

import { useSystemEntryClaims } from './useSystemEntryClaims';

type ShareDestination = { kind: 'draft'; agentId: string } | { kind: 'session'; sessionId: string };
type StartupShareCheck = ReturnType<typeof useSystemEntryClaims>;

const SystemShareContext = createContext<{
  isPending: boolean;
  startupShareCheck: StartupShareCheck;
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
  const { t } = useTranslation();
  const { toast } = useToast();
  const [pendingShare, setPendingShare] = useState<PendingSystemShare>();
  const [reclaimPaused, setReclaimPaused] = useState(false);
  const [startupShareCheck, setStartupShareCheck] = useState<StartupShareCheck>('checking');
  // The phase prevents same-pass deliveries and double taps before React commits state.
  const phase = useRef<'idle' | 'choosing' | 'accepting' | 'cancelling'>('idle');
  const activeShareIdRef = useRef<string | undefined>(undefined);
  const hasEnteredDestination = useRef(false);
  const isDestinationRef = useRef(false);

  useEffect(() => {
    return () => {
      activeShareIdRef.current = undefined;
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

  const leaveDestination = useCallback(() => {
    const shouldDiscard = phase.current !== 'accepting';
    phase.current = 'idle';
    if (activeShareIdRef.current === pendingShare?.id) {
      activeShareIdRef.current = undefined;
    }
    setPendingShare(undefined);
    if (pendingShare && shouldDiscard) {
      void module.discard(pendingShare.id).catch(() => {});
    }
  }, [module, pendingShare]);

  const deliver = useCallback(
    (share: PendingSystemShare) => {
      if (phase.current !== 'idle') return false;
      phase.current = 'choosing';
      activeShareIdRef.current = share.id;
      setReclaimPaused(false);
      setPendingShare(share);
      router.push('/share-destination');
      return true;
    },
    [router],
  );
  const showFailure = useCallback(() => {
    toast.show({ label: t('systemEntry.failed'), variant: 'danger' });
  }, [t, toast]);

  const select = useCallback(
    (destination: ShareDestination) => {
      if (!pendingShare || phase.current !== 'choosing') return;
      const targetShareId = pendingShare.id;
      phase.current = 'accepting';
      void (async () => {
        try {
          const action = await module.accept(targetShareId);
          if (activeShareIdRef.current !== targetShareId || !isDestinationRef.current) {
            return;
          }
          const composerHandoff = createChatComposerHandoff({
            attachments: action.files.map(toShareAttachment),
            draft: action.text,
          });
          router.dismissTo(chatHref({ ...destination, composerHandoff }));
        } catch {
          if (activeShareIdRef.current !== targetShareId) {
            return;
          }
          activeShareIdRef.current = undefined;
          hasEnteredDestination.current = false;
          phase.current = 'idle';
          setReclaimPaused(true);
          setPendingShare(undefined);
          showFailure();
          if (isDestinationRef.current) {
            if (router.canGoBack()) router.back();
            else router.replace('/');
          }
        }
      })();
    },
    [module, pendingShare, router, showFailure],
  );

  const cancel = useCallback(() => {
    if (phase.current !== 'choosing') return;
    phase.current = 'cancelling';
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);
  const isPending = Boolean(pendingShare);
  const context = useMemo(
    () => ({ isPending, startupShareCheck, select, cancel }),
    [isPending, startupShareCheck, select, cancel],
  );
  return (
    <SystemShareContext value={context}>
      <SystemEntryRouteObserver
        module={module}
        canClaim={!isPending && !reclaimPaused}
        isDestinationRef={isDestinationRef}
        hasEnteredDestination={hasEnteredDestination}
        onLeave={leaveDestination}
        onDeliver={deliver}
        onFailure={showFailure}
        onStartupShareCheck={setStartupShareCheck}
      />
      {children}
    </SystemShareContext>
  );
}

function SystemEntryRouteObserver({
  module,
  canClaim,
  isDestinationRef,
  hasEnteredDestination,
  onLeave,
  onDeliver,
  onFailure,
  onStartupShareCheck,
}: {
  module: SystemEntryModule;
  canClaim: boolean;
  isDestinationRef: RefObject<boolean>;
  hasEnteredDestination: RefObject<boolean>;
  onLeave: () => void;
  onDeliver: (share: PendingSystemShare) => boolean;
  onFailure: () => void;
  onStartupShareCheck: (status: StartupShareCheck) => void;
}) {
  const pathname = usePathname();
  const navigation = useRootNavigationState();
  const { state: account } = useAccount();
  const accountReady =
    !isAccountRoute(pathname) &&
    !account.isRestoringSession &&
    !(account.isEnterprise && account.needsSignIn);
  const isDestination = pathname === '/share-destination';
  const canDeliver = accountReady && Boolean(navigation?.key) && !isDestination;

  useLayoutEffect(() => {
    isDestinationRef.current = isDestination;
  }, [isDestinationRef, isDestination]);
  useEffect(() => {
    if (isDestination) {
      hasEnteredDestination.current = true;
    } else if (hasEnteredDestination.current && accountReady) {
      hasEnteredDestination.current = false;
      onLeave();
    }
  }, [accountReady, hasEnteredDestination, isDestination, onLeave]);

  const startupShareCheck = useSystemEntryClaims({
    deliver: (share) => canDeliver && onDeliver(share),
    isReady: canDeliver && canClaim,
    module,
    onFailure,
  });
  useLayoutEffect(() => {
    onStartupShareCheck(startupShareCheck);
  }, [onStartupShareCheck, startupShareCheck]);
  return null;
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
