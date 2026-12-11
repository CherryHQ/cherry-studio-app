// The app's input surface, shared by chat and painting. Assembled by the
// caller: `ComposerSurface` is the root and owns the send protocol, everything
// else is a part to arrange inside it, alongside the presentational
// `Composer.*` parts from `@cherrystudio/ui`.
//
// `utils/composerAttachments` is deliberately left deep-importable so logic-only
// consumers and its node-env tests do not have to load this barrel and,
// through it, the native modules the pickers and the field pull in.
export { ComposerAttachments } from './components/ComposerAttachments';
export { ComposerDropArea } from './components/ComposerDropArea';
export { ComposerAttachmentStrip } from './components/ComposerAttachmentStrip';
export { ComposerDock } from './components/ComposerDock';
export { ComposerEditor, ComposerEditorAccessories } from './components/ComposerEditor';
export { ComposerField } from './components/ComposerField';
export { ComposerMenu } from './components/ComposerMenu';
export { ComposerModelPill, ComposerModelPillButton } from './components/ComposerModelPill';
export { ComposerSessionProvider } from './components/ComposerSessionProvider';
export {
  ComposerSurface,
  type ComposerSendPayload,
  useComposerSubmit,
} from './components/ComposerSurface';
export { useComposerMediaActions } from './hooks/useComposerMediaActions';
export { useComposerDocumentPicker } from './hooks/useComposerDocumentPicker';
export {
  type ComposerAttachmentStore,
  useComposerActions,
  useComposerAttachments,
  useComposerDraftSelector,
  useComposerHasSendableContent,
  useComposerIsSubmitting,
  useComposerMeta,
  useComposerPresentationActions,
  useComposerPresentationSignals,
  useComposerPresentationState,
  useComposerState,
  useOptionalComposerFocusSource,
  useOptionalComposerPresentationSignals,
  useOptionalComposerPresentationState,
} from './context/ComposerProvider';

export { useComposerSendError } from './hooks/useComposerSendError';
export { ComposerDismissArea } from './components/ComposerDismissArea';

export { getComposerExtraBottomOffset } from './utils/composerDockOffset';
export { useComposerHandoffAppend } from './hooks/useComposerHandoffAppend';
export { useComposerEvents } from './hooks/useComposerEvents';
export { useComposerKeyboardInterruption } from './hooks/useComposerKeyboardInterruption';
export { useComposerPickerSession } from './hooks/useComposerPickerSession';
export { useComposerDraftModelHandoff } from './hooks/useComposerDraftModelHandoff';
export { useComposerDeliveryReceipt } from './hooks/useComposerDeliveryReceipt';
export { useChatInputReasoningEffortSelection } from './hooks/useChatInputReasoningEffortSelection';
