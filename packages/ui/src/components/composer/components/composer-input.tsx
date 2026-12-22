import { TextInputWrapper } from 'expo-paste-input';
import { use, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { type LayoutChangeEvent, Platform, StyleSheet } from 'react-native';
import { type ContextMenuItem, EnrichedMarkdownTextInput } from 'react-native-enriched-markdown';
import { useCSSVariable, useResolveClassNames } from 'uniwind';

import { useThemeColor } from '../../../utils/use-theme-color';
import type { ComposerInputHandle, ComposerInputProps } from '../composer.types';
import {
  type ComposerFieldFocusRect,
  ComposerFocusContext,
  useComposerActions,
  useComposerValue,
} from '../hooks/use-composer-context';
import {
  pasteWrapperStyle,
  surfacePaddingHorizontal,
  surfacePaddingTop,
  textInputBoxStyle,
} from '../utils/composer-layout';
import { composerTextStyle } from '../utils/composer-text-style/composer-text-style';
import { useComposerEditorInput } from './composer-editor';

const inputStyle = { ...textInputBoxStyle, ...composerTextStyle };
const fillWrapperStyle = { ...pasteWrapperStyle, height: '100%' } as const;
const fillInputStyle = { height: '100%', maxHeight: '100%' } as const;

/**
 * The text field, growing with its content up to a capped height.
 *
 * The value the caller sees is **Markdown**, not the glyphs on screen: an
 * inserted entity — a tool mention — is a link, and its identity lives in the
 * URL rather than in the words it renders as. Plain text would throw that away
 * the moment it left the field.
 *
 * Nothing here parses what the user types. The underlying input only applies
 * styles it is told to apply, so typed `**stars**` stay stars, and the
 * serializer only writes delimiters around ranges that were actually styled.
 */
export function ComposerInput({
  autoFocus = false,
  insertNewlineLabel = 'Insert newline',
  layout,
  markdownStyle,
  mentions,
  onBlur,
  onFocus,
  onLayout,
  onLinkPress,
  onPaste,
  onReturnSubmit,
  placeholder,
  ref,
  style,
  submitOnReturn = false,
  testID,
}: ComposerInputProps) {
  const value = useComposerValue('Composer.Input');
  const { changeText } = useComposerActions('Composer.Input');
  const composerFocus = use(ComposerFocusContext);
  const editorInput = useComposerEditorInput(value.length > 0);
  const inputLayout = layout ?? editorInput?.layout ?? 'content';
  const editorInset = editorInput?.style;
  const fieldStyle = editorInput && inputLayout === 'fill' ? undefined : style;
  // The rich editor is a Fabric host rather than RN's TextInput, so Uniwind
  // cannot resolve a className on it. Resolve the two base text properties here
  // instead. Use the font-size-only utility deliberately: the upstream Android
  // editor currently mixes dp and px when applying `lineHeight`, collapsing its
  // native line box and caret.
  const baseTextStyle = useResolveClassNames('text-(length:--text-base) text-foreground');
  const linkColor = useThemeColor('link');
  const entityStyle = useMemo(() => {
    if (!mentions) return markdownStyle;

    const link = { color: linkColor, underline: false };
    const linkVariants = Object.fromEntries(
      Object.entries(mentions).map(([pattern, icon]) => [
        pattern,
        icon ? { ...link, icon: icon.base64, iconTint: icon.tint } : link,
      ]),
    );
    return { link, linkVariants };
  }, [linkColor, markdownStyle, mentions]);
  const placeholderStyle = useResolveClassNames('text-muted-foreground');
  const [selectionTint, selectionHighlight, selectionFallback] = useCSSVariable([
    '--color-muted-foreground',
    '--color-selection-highlight',
    '--color-secondary',
  ]);
  const selectionColor =
    Platform.OS === 'android'
      ? selectionHighlight
      : Platform.OS === 'ios'
        ? selectionTint
        : selectionFallback;
  const fallbackRef = useRef<ComposerInputHandle | null>(null);
  const inputRef = ref ?? fallbackRef;
  const isFocusedRef = useRef(false);
  const focusOwnerRef = useRef({});
  const handleFocus = useCallback<NonNullable<ComposerInputProps['onFocus']>>(() => {
    isFocusedRef.current = true;
    onFocus?.();
  }, [onFocus]);
  const handleBlur = useCallback(() => {
    isFocusedRef.current = false;
    onBlur?.();
  }, [onBlur]);

  useEffect(() => {
    if (!composerFocus) return;
    const unregister = composerFocus.registerInput(inputRef, isFocusedRef);
    return () => {
      isFocusedRef.current = false;
      unregister();
    };
  }, [composerFocus, inputRef]);

  const handleStandaloneWrapperLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (!composerFocus) return;
      const { height, y } = event.nativeEvent.layout;
      if (height <= 0) return;
      const topInset = y <= surfacePaddingTop ? y : 0;
      const rect: ComposerFieldFocusRect = {
        height: height + topInset,
        left: surfacePaddingHorizontal,
        right: surfacePaddingHorizontal,
        top: y - topInset,
      };
      composerFocus.setFieldFocusRect(focusOwnerRef.current, rect);
    },
    [composerFocus],
  );

  useEffect(
    () => () => {
      composerFocus?.clearFieldFocusRect(focusOwnerRef.current);
    },
    [composerFocus],
  );
  const contextMenuItems = useMemo<ContextMenuItem[]>(
    () =>
      submitOnReturn && onReturnSubmit
        ? [
            {
              text: insertNewlineLabel,
              onPress: ({ selection }) => {
                const input = inputRef.current;
                // Long press can select a word. Preserve it and insert after the selection.
                const cursor = Math.max(selection.start, selection.end);
                input?.setSelection(cursor, cursor);
                input?.insertText('\n');
              },
            },
          ]
        : [],
    [inputRef, insertNewlineLabel, onReturnSubmit, submitOnReturn],
  );
  // The field is uncontrolled — it owns its own text and we mirror it out. This
  // records what it last told us so the sync below can tell a value that came
  // back from the field from one the caller pushed in.
  const emitted = useRef(value);
  // Flattened rather than passed as an array: this input takes a single style
  // object, not RN's `StyleProp`.
  const resolvedStyle = useMemo(
    () =>
      StyleSheet.flatten([
        baseTextStyle,
        inputStyle,
        inputLayout === 'fill' && fillInputStyle,
        fieldStyle,
        editorInset,
      ]),
    [baseTextStyle, editorInset, fieldStyle, inputLayout],
  );

  const handleChangeMarkdown = useCallback(
    (markdown: string) => {
      emitted.current = markdown;
      changeText(markdown);
    },
    [changeText],
  );

  const handleLinkPress = useCallback(
    (event: { url: string; x: number; y: number; width: number; height: number }) => {
      if (!onLinkPress) return;
      const draft = emitted.current;
      inputRef.current?.measureInWindow((pageX, pageY) => {
        if (emitted.current !== draft) return;
        onLinkPress({
          url: event.url,
          pageX: pageX + event.x,
          pageY: pageY + event.y,
          width: event.width,
          height: event.height,
        });
      });
    },
    [inputRef, onLinkPress],
  );

  // Pushes a caller-side change — send clearing the draft, a failed send
  // restoring it — down into the field. Guarded on `emitted`, or every
  // keystroke would round-trip through here and fight the native input for the
  // caret. Dispatch during the same commit as the caller's UI update so sent
  // messages cannot leave the native draft waiting for passive effects to clear.
  useLayoutEffect(() => {
    if (value === emitted.current) {
      return;
    }

    emitted.current = value;
    inputRef.current?.setValue(value);
  }, [inputRef, value]);

  return (
    // Wrapped unconditionally, even with no `onPaste`. It costs one native view,
    // and the alternative — wrapping only when the prop is present — would make
    // the field's own view hierarchy depend on a callback, so a caller adding
    // paste support later would be debugging a layout change they didn't make.
    <TextInputWrapper
      onLayout={editorInput === null && composerFocus ? handleStandaloneWrapperLayout : undefined}
      onPaste={onPaste}
      style={inputLayout === 'fill' ? fillWrapperStyle : pasteWrapperStyle}
    >
      <EnrichedMarkdownTextInput
        autoFocus={autoFocus}
        contextMenuItems={contextMenuItems}
        cursorColor={typeof selectionTint === 'string' ? selectionTint : undefined}
        selectionColor={typeof selectionColor === 'string' ? selectionColor : undefined}
        // Set once. Every later change goes through the sync effect above.
        defaultValue={value || undefined}
        // Turning `google.com` into a link as the user types would mint the one
        // entity this field is supposed to reserve for mentions.
        linkRegex={null}
        markdownStyle={entityStyle}
        multiline
        onBlur={handleBlur}
        onChangeMarkdown={handleChangeMarkdown}
        onFocus={handleFocus}
        onLayout={onLayout}
        onLinkPress={onLinkPress ? handleLinkPress : undefined}
        onSubmit={submitOnReturn ? onReturnSubmit : undefined}
        submitOnReturn={submitOnReturn && onReturnSubmit !== undefined}
        placeholder={placeholder}
        placeholderTextColor={
          typeof placeholderStyle.color === 'string' ? placeholderStyle.color : undefined
        }
        ref={inputRef}
        // This is a composer, not an editor: the selection menu's Format
        // submenu and "Copy as Markdown" both offer to do things the rest of
        // the field gives no way to see or undo.
        selectionMenuConfig={{ copyAsMarkdown: { enabled: false }, format: { enabled: false } }}
        style={resolvedStyle ?? undefined}
        testID={testID}
      />
    </TextInputWrapper>
  );
}

ComposerInput.displayName = 'Composer.Input';
