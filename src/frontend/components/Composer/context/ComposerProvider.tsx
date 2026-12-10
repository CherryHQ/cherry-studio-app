import type { ComposerInputHandle } from '@cherrystudio/ui/components';
import {
  createContext,
  type PropsWithChildren,
  type RefObject,
  type SetStateAction,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import type { FocusSource } from '@/frontend/appShell/navigation/chat';
import type { FileEntryId } from '@/shared/data/types/file';

import { type ComposerDraft, createComposerValue } from '../ComposerDraft';
import { useComposerPresentation } from '../hooks/useComposerPresentation';
import type {
  ComposerAttachmentDraft,
  ComposerAttachmentReady,
} from '../utils/composerAttachments';

/**
 * What a caller reads to render around the composer — chat's send handler needs
 * the draft, painting's mode resolution needs the attachments. Split from the
 * actions so a component that only dispatches does not re-render on every
 * keystroke.
 */
type ComposerStateContextValue = {
  attachments: readonly ComposerAttachmentDraft[];
  draft: string;
  isSubmitting: boolean;
};

type ComposerActionsContextValue = {
  beginSendAttempt: () => number | null;
  endSendAttempt: () => void;
  /** Non-subscribing snapshot read for handlers and layout effects. */
  getState: () => ComposerStateContextValue;
  /** User edits relinquish any caller-owned draft operation before changing the text. */
  editDraft: (draft: string) => void;
  /** Announces user edits and accepted send attempts, including changes to an empty draft. */
  subscribeDraftEdits: (listener: () => void) => () => void;
  subscribeAttachmentChanges?: (
    listener: (attachments: readonly ComposerAttachmentDraft[]) => void,
  ) => () => void;
  addAttachments: (attachments: ComposerAttachmentDraft[]) => void;
  restoreAttachments: (attachments: ComposerAttachmentReady[]) => void;
  clearAttachments: () => void;
  removeAttachment: (attachmentId: string) => void;
  setAttachments: (attachments: ComposerAttachmentDraft[]) => void;
  replaceAttachment: (
    attachmentId: string,
    sourceId: FileEntryId,
    replacement: ComposerAttachmentReady,
  ) => boolean;
  /**
   * Replaces the whole draft. Only for the cases that own it wholesale — send
   * clearing it, a failed send restoring it with a functional update to preserve newer text,
   * dictation rewriting its live text only while the draft is still what it wrote. Anything that *adds* to what the
   * user wrote goes through `inputRef` instead: the field owns the buffer and
   * the caret, and a string handed in here would land at neither.
   */
  setDraft: (draft: SetStateAction<string>) => void;
};

export type ComposerAttachmentStore = Pick<
  ComposerActionsContextValue,
  | 'restoreAttachments'
  | 'addAttachments'
  | 'clearAttachments'
  | 'removeAttachment'
  | 'setAttachments'
  | 'replaceAttachment'
  | 'subscribeAttachmentChanges'
> & {
  attachments: readonly ComposerAttachmentDraft[];
  /** Optional synchronous reader so handlers/effects see committed attachments immediately. */
  getAttachments?: () => readonly ComposerAttachmentDraft[];
};

type ComposerMetaContextValue = {
  failedSend?: ComposerDraft['failedSend'];
  /**
   * The field itself, for the two things no prop can express: taking focus
   * away, and inserting an entity — a tool mention is a link, and no string
   * handed to `setDraft` would carry its URL.
   */
  inputRef: RefObject<ComposerInputHandle | null>;
};

type ComposerPresentationStateContextValue = ReturnType<typeof useComposerPresentation>['state'];
type ComposerPresentationSignalsContextValue = ReturnType<
  typeof useComposerPresentation
>['signals'];
type ComposerPresentationActionsContextValue = ReturnType<
  typeof useComposerPresentation
>['actions'];

const ComposerStateContext = createContext<ComposerStateContextValue | null>(null);
const ComposerAttachmentsContext = createContext<readonly ComposerAttachmentDraft[] | null>(null);
const ComposerDraftStoreContext = createContext<ComposerDraft | null>(null);
const ComposerActionsContext = createContext<ComposerActionsContextValue | null>(null);
const ComposerMetaContext = createContext<ComposerMetaContextValue | null>(null);
const ComposerFocusSourceContext = createContext<FocusSource | undefined>(undefined);
const ComposerPresentationStateContext =
  createContext<ComposerPresentationStateContextValue | null>(null);
const ComposerPresentationSignalsContext =
  createContext<ComposerPresentationSignalsContextValue | null>(null);
const ComposerPresentationActionsContext =
  createContext<ComposerPresentationActionsContextValue | null>(null);

function ComposerStateProvider({
  attachments,
  buffer,
  children,
}: PropsWithChildren<{
  attachments: readonly ComposerAttachmentDraft[];
  buffer: ComposerDraft;
}>) {
  const draft = useSyncExternalStore(buffer.text.subscribe, buffer.text.get, buffer.text.get);
  const isSubmitting = useSyncExternalStore(
    buffer.submitting.subscribe,
    buffer.submitting.get,
    buffer.submitting.get,
  );
  const stateValue = useMemo(
    () => ({ attachments, draft, isSubmitting }),
    [attachments, draft, isSubmitting],
  );
  return <ComposerStateContext value={stateValue}>{children}</ComposerStateContext>;
}

type ComposerProviderProps = PropsWithChildren<{
  attachmentStore: ComposerAttachmentStore;
  draftStore: ComposerDraft;
  retainEditing?: boolean;
  failedSend?: ComposerDraft['failedSend'];
  isFocused?: boolean;
  focusSource?: FocusSource;
}>;

/**
 * The draft, its attachments, and a handle on the field — the three things both
 * the composer and its caller need, which is why they are context rather than
 * props. Anything only one caller cares about (chat's selected tool and
 * reasoning effort, painting's image params) stays that caller's own state.
 */
export function ComposerProvider({
  attachmentStore,
  children,
  draftStore: buffer,
  retainEditing,
  failedSend,
  isFocused = true,
  focusSource,
}: ComposerProviderProps) {
  const [localFocusSource] = useState(() => createComposerValue(isFocused));
  useLayoutEffect(() => {
    if (!focusSource) localFocusSource.set(isFocused);
  }, [focusSource, isFocused, localFocusSource]);
  const inputRef = useRef<ComposerInputHandle | null>(null);
  const setDraft = buffer.setText;
  const draftEditListeners = useRef(new Set<() => void>());
  const subscribeDraftEdits = useCallback((listener: () => void) => {
    draftEditListeners.current.add(listener);
    return () => {
      draftEditListeners.current.delete(listener);
    };
  }, []);
  const editDraft = useCallback(
    (next: string) => {
      draftEditListeners.current.forEach((listener) => listener());
      setDraft(next);
    },
    [setDraft],
  );
  const beginSendAttempt = useCallback(() => {
    const attempt = buffer.beginSend();
    if (attempt !== null) draftEditListeners.current.forEach((listener) => listener());
    return attempt;
  }, [buffer]);
  const endSendAttempt = buffer.endSend;
  const presentation = useComposerPresentation(inputRef, retainEditing);
  const {
    addAttachments,
    attachments,
    clearAttachments,
    getAttachments,
    removeAttachment,
    replaceAttachment,
    restoreAttachments,
    setAttachments,
    subscribeAttachmentChanges,
  } = attachmentStore;
  const attachmentsRef = useRef(attachments);
  useLayoutEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);
  const getState = useCallback<() => ComposerStateContextValue>(
    () => ({
      attachments: getAttachments ? getAttachments() : attachmentsRef.current,
      draft: buffer.text.get(),
      isSubmitting: buffer.submitting.get(),
    }),
    [buffer, getAttachments],
  );

  const actionsValue = useMemo(
    () => ({
      beginSendAttempt,
      endSendAttempt,
      getState,
      editDraft,
      subscribeDraftEdits,
      addAttachments,
      clearAttachments,
      removeAttachment,
      setAttachments,
      replaceAttachment,
      restoreAttachments,
      setDraft,
      subscribeAttachmentChanges,
    }),
    [
      beginSendAttempt,
      endSendAttempt,
      getState,
      editDraft,
      subscribeDraftEdits,
      addAttachments,
      clearAttachments,
      removeAttachment,
      setAttachments,
      replaceAttachment,
      restoreAttachments,
      setDraft,
      subscribeAttachmentChanges,
    ],
  );

  const metaValue = useMemo(() => ({ inputRef, failedSend }), [failedSend]);

  return (
    <ComposerDraftStoreContext value={buffer}>
      <ComposerAttachmentsContext value={attachments}>
        <ComposerActionsContext value={actionsValue}>
          <ComposerMetaContext value={metaValue}>
            <ComposerPresentationStateContext value={presentation.state}>
              <ComposerPresentationSignalsContext value={presentation.signals}>
                <ComposerPresentationActionsContext value={presentation.actions}>
                  <ComposerStateProvider attachments={attachments} buffer={buffer}>
                    <ComposerFocusSourceContext value={focusSource ?? localFocusSource}>
                      {children}
                    </ComposerFocusSourceContext>
                  </ComposerStateProvider>
                </ComposerPresentationActionsContext>
              </ComposerPresentationSignalsContext>
            </ComposerPresentationStateContext>
          </ComposerMetaContext>
        </ComposerActionsContext>
      </ComposerAttachmentsContext>
    </ComposerDraftStoreContext>
  );
}

export function useComposerState() {
  const context = use(ComposerStateContext);

  if (!context) {
    throw new Error('useComposerState must be used within ComposerSessionProvider');
  }

  return context;
}

/** Subscribes only to a derived slice of the draft text so unchanged values skip re-renders. */
export function useComposerDraftSelector<T>(selector: (draft: string) => T): T {
  const buffer = use(ComposerDraftStoreContext);

  if (!buffer) {
    throw new Error('useComposerDraftSelector must be used within ComposerSessionProvider');
  }

  const getSnapshot = () => selector(buffer.text.get());
  return useSyncExternalStore(buffer.text.subscribe, getSnapshot, getSnapshot);
}

/** Subscribes only to staged attachments; typing in the draft never re-renders callers. */
export function useComposerAttachments(): readonly ComposerAttachmentDraft[] {
  const attachments = use(ComposerAttachmentsContext);

  if (!attachments) {
    throw new Error('useComposerAttachments must be used within ComposerSessionProvider');
  }

  return attachments;
}

/** Subscribes only to whether a send attempt is currently in flight. */
export function useComposerIsSubmitting(): boolean {
  const buffer = use(ComposerDraftStoreContext);

  if (!buffer) {
    throw new Error('useComposerIsSubmitting must be used within ComposerSessionProvider');
  }

  return useSyncExternalStore(
    buffer.submitting.subscribe,
    buffer.submitting.get,
    buffer.submitting.get,
  );
}

function selectHasNonEmptyDraft(draft: string) {
  return draft.trim().length > 0;
}

/** Flips only when the composer crosses between empty and sendable content. */
export function useComposerHasSendableContent(): boolean {
  const hasText = useComposerDraftSelector(selectHasNonEmptyDraft);
  const attachments = useComposerAttachments();
  return hasText || attachments.length > 0;
}

export function useComposerActions() {
  const context = use(ComposerActionsContext);

  if (!context) {
    throw new Error('useComposerActions must be used within ComposerSessionProvider');
  }

  return context;
}

export function useComposerMeta() {
  const context = use(ComposerMetaContext);

  if (!context) {
    throw new Error('useComposerMeta must be used within ComposerSessionProvider');
  }

  return context;
}

export function useComposerPresentationState() {
  const context = use(ComposerPresentationStateContext);

  if (!context) {
    throw new Error('useComposerPresentationState must be used within ComposerSessionProvider');
  }

  return context;
}

export function useComposerPresentationSignals() {
  const context = use(ComposerPresentationSignalsContext);

  if (!context) {
    throw new Error('useComposerPresentationSignals must be used within ComposerSessionProvider');
  }

  return context;
}

export function useOptionalComposerPresentationSignals() {
  return use(ComposerPresentationSignalsContext);
}

export function useOptionalComposerFocusSource() {
  return use(ComposerFocusSourceContext);
}

export function useOptionalComposerPresentationState() {
  return use(ComposerPresentationStateContext);
}

export function useComposerPresentationActions() {
  const context = use(ComposerPresentationActionsContext);

  if (!context) {
    throw new Error('useComposerPresentationActions must be used within ComposerSessionProvider');
  }

  return context;
}
