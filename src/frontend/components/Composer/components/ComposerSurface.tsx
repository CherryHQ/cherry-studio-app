import { Composer, useComposerExpansion, useToast } from '@cherrystudio/ui/components';
import { useVisualThemePaused } from '@cherrystudio/ui/visual-theme-contract';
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

import {
  useComposerActions,
  useComposerAttachments,
  useComposerDraftSelector,
  useComposerHasSendableContent,
  useComposerIsSubmitting,
  useComposerMeta,
  useComposerPresentationActions,
  useComposerPresentationSignals,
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

/** The same guarded submission used by the surface's send button. */
export function useComposerSubmit() {
  const submit = use(ComposerSubmitContext);
  if (!submit) throw new Error('useComposerSubmit must be rendered inside a ComposerSurface');
  return submit;
}

export type ComposerSendPayload = {
  attachments: readonly ComposerAttachmentReady[];
  text: string;
};

type ComposerSurfaceProps = PropsWithChildren<{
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
  const themePaused = useVisualThemePaused();
  const isFrozen = occluded || themePaused;
  const { getState } = useComposerActions();
  const selector = useMemo(() => {
    if (!isFrozen) return selectDraft;
    const snapshot = getState().draft;
    return () => snapshot;
  }, [getState, isFrozen]);
  const value = useComposerDraftSelector(selector);
  return <Composer {...props} value={value} />;
}

/**
 * The composer root, and the one piece of it that is not pluggable. Everything
 * inside is the caller's to arrange, but sending is a protocol rather than a
 * part — trim, clear before awaiting, restore the draft *and* the attachments
 * if it rejects, explain the outcome, and log. Two screens assembling that
 * separately would be two implementations of it. Since this is what renders the surface, there is no
 * way to compose a composer that skips it.
 */
export function ComposerSurface({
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
  const { failedSend, isFocused } = useComposerMeta();
  const { isInputFocused } = useComposerPresentationSignals();
  useLayoutEffect(() => {
    if (!failedSend || !isFocused) return;
    const report = () => {
      const failure = failedSend.get();
      if (!failure) return;
      failedSend.set(undefined);
      reportSendError(failure.error, failure.attemptId);
    };
    const unsubscribe = failedSend.subscribe(report);
    report();
    return unsubscribe;
  }, [failedSend, isFocused, reportSendError]);
  const attachments = useComposerAttachments();
  const isSubmitting = useComposerIsSubmitting();
  const hasContent = useComposerHasSendableContent();
  const {
    restoreAttachments,
    beginSendAttempt,
    clearAttachments,
    editDraft,
    endSendAttempt,
    getState,
    setDraft,
  } = useComposerActions();
  const { dismissInput } = useComposerPresentationActions();
  const isStopOnly = streaming && !allowFollowUp;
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

      const draftSnapshot = nativeDraft ?? draft;

      setDraft('');
      clearAttachments();
      collapseEditor?.();
      if (dismissKeyboardOnSend) {
        // Native blur preserves the system keyboard transition that the dock follows.
        dismissInput();
      }

      try {
        await onSend({ attachments: attachmentSnapshot, text: draftSnapshot.trim() });
      } catch (error) {
        setDraft((current) =>
          current ? [draftSnapshot, current].filter(Boolean).join('\n') : draftSnapshot,
        );
        restoreAttachments(attachmentSnapshot);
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
      labels?.sendFailed,
      restoreAttachments,
      setDraft,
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
  const handleStop = useCallback(() => latest.current.onStop(), []);
  const sendLabel = labels?.send ?? t('chat.input.action.sendMessage');
  const stopLabel = labels?.stop ?? t('chat.input.action.stopGenerating');
  const composerLabels = useMemo(
    () => ({ send: sendLabel, stop: stopLabel }),
    [sendLabel, stopLabel],
  );

  return (
    <ComposerSubmitContext value={handleReturnSubmit}>
      <ComposerValueBridge
        activeSignal={isInputFocused}
        canSend={isSendable}
        labels={composerLabels}
        occluded={occluded}
        onChangeText={editDraft}
        onSend={handleSend}
        onStop={handleStop}
        streaming={isStopOnly || (streaming && !hasContent)}
        testID={testID}
      >
        {children}
      </ComposerValueBridge>
    </ComposerSubmitContext>
  );
}
