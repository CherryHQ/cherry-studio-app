import { Composer, useComposerExpansion, useToast } from '@cherrystudio/ui/components';
import { cancelHaptics, haptics } from '@cherrystudio/ui/haptics';
import {
  type ComponentProps,
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import { useTranslation } from 'react-i18next';

import { loggerService } from '@/shared/core/logger/LoggerService';

import type { ComposerDraft } from '../ComposerDraft';
import {
  useComposerActions,
  useComposerAttachments,
  useComposerDraftSelector,
  useComposerHasSendableContent,
  useComposerIsSubmitting,
  useComposerMeta,
  useComposerPresentationActions,
  useOptionalComposerFocusSource,
} from '../context/ComposerProvider';
import { useComposerSendError } from '../hooks/useComposerSendError';
import {
  type ComposerAttachmentReady,
  hasComposerSendableContent,
  hasImportingComposerAttachments,
  isComposerAttachmentReady,
} from '../utils/composerAttachments';

const logger = loggerService.withContext('ComposerSurface');
const ComposerSubmitContext = createContext<((markdown: string) => Promise<void>) | null>(null);
const ComposerStandaloneStopContext = createContext<(() => void) | undefined>(undefined);

/** The same guarded submission used by the surface's send button. */
export function useComposerSubmit() {
  const submit = use(ComposerSubmitContext);
  if (!submit) throw new Error('useComposerSubmit must be rendered inside a ComposerSurface');
  return submit;
}

/** The primary button's stop action while a drafted follow-up occupies the send slot. */
export function useComposerStandaloneStop() {
  return use(ComposerStandaloneStopContext);
}

export type ComposerSendPayload = {
  attachments: readonly ComposerAttachmentReady[];
  text: string;
};

type ComposerSurfaceProps = PropsWithChildren<{
  /** Remote services can require confirmed admission before text leaves the field. */
  sendPolicy?: 'optimistic' | 'confirmed';
  /** Chat can queue a follow-up while the current answer streams. */
  allowFollowUp?: boolean;
  /** Omit for the default: there is text, or there is an attachment. */
  canSend?: boolean;
  dismissKeyboardOnSend?: boolean;
  /** A message for a failure the caller recognises; `undefined` falls back. */
  getSendErrorLabel?: (error: unknown) => string | undefined;
  labels?: {
    send: string;
    sendFailed: string;
    stop: string;
  };
  occluded?: boolean;
  onSend: (payload: ComposerSendPayload) => Promise<void>;
  onStop: () => void;
  streaming: boolean;
  testID?: string;
}>;

function selectDraft(draft: string) {
  return draft;
}

function ComposerValueBridge({
  occluded = false,
  ...props
}: Omit<ComponentProps<typeof Composer>, 'value'> & { occluded?: boolean }) {
  const { getState } = useComposerActions();
  const selector = useMemo(() => {
    if (!occluded) return selectDraft;
    const snapshot = getState().draft;
    return () => snapshot;
  }, [getState, occluded]);
  const value = useComposerDraftSelector(selector);
  return <Composer {...props} value={value} />;
}

function ComposerFailedSendObserver({
  failedSend,
  reportSendError,
}: {
  failedSend: ComposerDraft['failedSend'];
  reportSendError: ReturnType<typeof useComposerSendError>;
}) {
  const focus = useOptionalComposerFocusSource();
  useLayoutEffect(() => {
    const report = () => {
      if (focus?.get() === false) return;
      const failure = failedSend.get();
      if (!failure) return;
      failedSend.set(undefined);
      reportSendError(failure.error, failure.attemptId);
    };
    const unsubscribe = failedSend.subscribe(report);
    const unsubscribeFocus = focus?.subscribe(report);
    report();
    return () => {
      unsubscribe();
      unsubscribeFocus?.();
    };
  }, [failedSend, focus, reportSendError]);
  return null;
}

/**
 * The composer root owns sending. Callers arrange the content while the surface applies the
 * admission policy, preserves newer edits, and reports the outcome.
 */
export function ComposerSurface({
  sendPolicy = 'optimistic',
  allowFollowUp = false,
  canSend,
  children,
  dismissKeyboardOnSend = true,
  getSendErrorLabel,
  labels,
  occluded = false,
  onSend,
  onStop,
  streaming,
  testID,
}: ComposerSurfaceProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const expansion = useComposerExpansion();
  const collapseEditor = expansion?.actions.collapse;
  const reportSendError = useComposerSendError({
    getSendErrorLabel,
    sendFailedLabel: labels?.sendFailed,
  });
  const { failedSend } = useComposerMeta();
  const attachments = useComposerAttachments();
  const isSubmitting = useComposerIsSubmitting();
  const hasContent = useComposerHasSendableContent();
  const {
    restoreAttachments,
    beginSendAttempt,
    clearAttachments,
    editDraft,
    endSendAttempt,
    removeAttachment,
    getState,
    setDraft,
  } = useComposerActions();
  const { dismissInput } = useComposerPresentationActions();
  const isStopOnly = streaming && !allowFollowUp;
  const shouldShowStandaloneStop = streaming && allowFollowUp && hasContent;
  const isSendable =
    !isSubmitting && !hasImportingComposerAttachments(attachments) && (canSend ?? hasContent);
  // The composer's actions must not change with what was typed (see CherryUI's `Composer`), and
  // callers rebuild their handlers on every update, so the handlers read these when invoked.
  const latest = useRef({ canSend, isStopOnly, onSend, onStop });
  useLayoutEffect(() => {
    latest.current = { canSend, isStopOnly, onSend, onStop };
  });

  const handleSend = useCallback(
    async (nativeDraft?: string) => {
      const { attachments, draft } = getState();
      const { onSend } = latest.current;
      const attachmentSnapshot = attachments.filter(isComposerAttachmentReady);
      if (attachmentSnapshot.length !== attachments.length) {
        logger.warn('Ignored message send with attachments that are not ready');
        toast.show({ label: labels?.sendFailed ?? t('chat.input.sendFailed'), variant: 'danger' });
        return;
      }

      const attemptId = beginSendAttempt();
      if (attemptId === null) {
        logger.debug('Ignored duplicate message send');
        return;
      }

      haptics.send();

      const draftSnapshot = nativeDraft ?? draft;

      if (sendPolicy === 'optimistic') {
        setDraft('');
        clearAttachments();
        collapseEditor?.();
        if (dismissKeyboardOnSend) dismissInput();
      }

      try {
        await onSend({ attachments: attachmentSnapshot, text: draftSnapshot.trim() });
        if (sendPolicy === 'confirmed') {
          setDraft((current) => (current === draftSnapshot ? '' : current));
          for (const attachment of attachmentSnapshot) removeAttachment(attachment.id);
          collapseEditor?.();
          if (dismissKeyboardOnSend) dismissInput();
        }
      } catch (error) {
        if (sendPolicy === 'optimistic') {
          setDraft((current) =>
            current ? [draftSnapshot, current].filter(Boolean).join('\n') : draftSnapshot,
          );
          restoreAttachments(attachmentSnapshot);
        }
        if (failedSend) failedSend.set({ error, attemptId });
        else reportSendError(error, attemptId);
      } finally {
        endSendAttempt();
      }
    },
    [
      beginSendAttempt,
      clearAttachments,
      collapseEditor,
      dismissInput,
      dismissKeyboardOnSend,
      endSendAttempt,
      failedSend,
      getState,
      reportSendError,
      removeAttachment,
      labels?.sendFailed,
      restoreAttachments,
      setDraft,
      sendPolicy,
      t,
      toast,
    ],
  );
  const handleReturnSubmit = useCallback(
    async (markdown: string) => {
      const { attachments, isSubmitting } = getState();
      const { canSend, isStopOnly } = latest.current;
      if (
        !isStopOnly &&
        !isSubmitting &&
        !hasImportingComposerAttachments(attachments) &&
        (canSend ?? hasComposerSendableContent(markdown, attachments))
      ) {
        await handleSend(markdown);
      }
    },
    [getState, handleSend],
  );
  const handleStop = useCallback(() => {
    cancelHaptics();
    haptics.light();
    latest.current.onStop();
  }, []);
  const sendLabel = labels?.send ?? t('chat.input.action.sendMessage');
  const stopLabel = labels?.stop ?? t('chat.input.action.stopGenerating');
  const composerLabels = useMemo(
    () => ({ send: sendLabel, stop: stopLabel }),
    [sendLabel, stopLabel],
  );

  return (
    <ComposerSubmitContext value={handleReturnSubmit}>
      {failedSend ? (
        <ComposerFailedSendObserver failedSend={failedSend} reportSendError={reportSendError} />
      ) : null}
      <ComposerStandaloneStopContext value={shouldShowStandaloneStop ? handleStop : undefined}>
        <ComposerValueBridge
          canSend={isSendable}
          labels={composerLabels}
          occluded={occluded}
          onChangeText={editDraft}
          onSend={handleSend}
          onStop={handleStop}
          streaming={streaming && !shouldShowStandaloneStop}
          testID={testID}
        >
          {children}
        </ComposerValueBridge>
      </ComposerStandaloneStopContext>
    </ComposerSubmitContext>
  );
}
