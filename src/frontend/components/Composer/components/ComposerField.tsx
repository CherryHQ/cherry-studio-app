import { Composer, type ComposerInputProps } from '@cherrystudio/ui/components';
import { useProductColorScheme } from '@cherrystudio/ui/utils';
import type { PasteEventPayload } from 'expo-paste-input';
import { use, useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { findNodeHandle } from 'react-native';

import pluginInlineIcons from '@/assets/plugins/inline-icons.json';
import skillInlineIcon from '@/assets/skills/inline-icon.json';
import { getPluginMentionIcons } from '@/frontend/utils/pluginIcons';

import {
  useComposerActions,
  useComposerMeta,
  useComposerPresentationActions,
} from '../context/ComposerProvider';
import { ComposerFieldReadyContext } from '../fieldReadiness';
import { createPastedImageAttachmentDraft } from '../utils/composerAttachments';

/**
 * The text field, plus the two things the package's own `Composer.Input` cannot
 * decide for itself: what a pasted image means, and what a link means. Holds the
 * ref that input-replacing surfaces blur and that the ＋ menu inserts through.
 */
type ComposerFieldProps = Pick<
  ComposerInputProps,
  | 'layout'
  | 'onBlur'
  | 'onFocus'
  | 'onLayout'
  | 'onLinkPress'
  | 'onReturnSubmit'
  | 'placeholder'
  | 'submitOnReturn'
  | 'testID'
> & { attachmentMode?: 'images' | 'text-only' };

export function ComposerField({
  layout,
  onBlur,
  onFocus,
  onLayout,
  onLinkPress,
  onReturnSubmit,
  placeholder,
  submitOnReturn,
  testID,
  attachmentMode = 'images',
}: ComposerFieldProps) {
  const { t } = useTranslation();
  const { addAttachments } = useComposerActions();
  const { inputRef } = useComposerMeta();
  const nativeTag = useRef<number | null>(null);
  const reportFieldReady = use(ComposerFieldReadyContext);
  const { registerInputTag, setFocusedInput } = useComposerPresentationActions();

  const theme = useProductColorScheme();

  const handlePaste = useCallback(
    (payload: PasteEventPayload) => {
      if (attachmentMode === 'images' && payload.type === 'images' && payload.uris.length > 0) {
        addAttachments(payload.uris.map(createPastedImageAttachmentDraft));
      }
    },
    [addAttachments, attachmentMode],
  );

  // Preserve the native editor's URL matching order and icon bytes across themes.
  const mentions = useMemo(
    () => ({
      ...getPluginMentionIcons(theme),
      '^skill://': { base64: skillInlineIcon['tool-case'], tint: true },
      '^selection://': { base64: pluginInlineIcons['file-text'], tint: true },
      '^ssh://': null,
      '^quote://': null,
    }),
    [theme],
  );

  const handleFocus = useCallback<NonNullable<ComposerInputProps['onFocus']>>(() => {
    setFocusedInput(inputRef.current);
    onFocus?.();
  }, [inputRef, onFocus, setFocusedInput]);

  const handleBlur = useCallback(() => {
    setFocusedInput(null);
    onBlur?.();
  }, [onBlur, setFocusedInput]);

  useLayoutEffect(
    () => () => {
      nativeTag.current = null;
      registerInputTag(null);
      setFocusedInput(null);
    },
    [registerInputTag, setFocusedInput],
  );

  useLayoutEffect(() => () => reportFieldReady?.(false), [reportFieldReady]);

  const handleLayout = useCallback<NonNullable<ComposerInputProps['onLayout']>>(
    (event) => {
      // The keyboard reports its focused field by native tag; this is the field's.
      const tag = findNodeHandle(event.currentTarget) ?? null;
      if (tag !== nativeTag.current) {
        nativeTag.current = tag;
        registerInputTag(tag);
      }
      onLayout?.(event);
      reportFieldReady?.(event.nativeEvent.layout.width > 0 && event.nativeEvent.layout.height > 0);
    },
    [onLayout, registerInputTag, reportFieldReady],
  );

  return (
    <Composer.Input
      insertNewlineLabel={t('chat.input.action.insertNewline')}
      layout={layout}
      mentions={mentions}
      onBlur={handleBlur}
      onFocus={handleFocus}
      onLayout={handleLayout}
      onLinkPress={onLinkPress}
      onPaste={handlePaste}
      onReturnSubmit={onReturnSubmit}
      placeholder={placeholder ?? t('chat.inputPlaceholder')}
      ref={inputRef}
      submitOnReturn={submitOnReturn}
      testID={testID}
    />
  );
}
