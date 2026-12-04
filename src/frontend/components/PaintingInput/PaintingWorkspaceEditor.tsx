import { Composer, Image, useComposerExpansion } from '@cherrystudio/ui/components';
import { type PropsWithChildren, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  ComposerAttachmentStrip,
  type ComposerAttachmentStore,
  ComposerEditor,
  ComposerEditorAccessories,
  useComposerMeta,
  useComposerPresentationState,
  useComposerState,
} from '@/frontend/components/Composer';
import type { ComposerAttachmentDraft } from '@/frontend/components/Composer/utils/composerAttachments';

/** Reference images stay compact until editing, then use the ordinary attachment area. */
export function PaintingWorkspaceEditor({
  attachments,
  children,
  headerBanner,
  onAttachmentRemove,
  onAttachmentReplace,
  placeholder,
  secondaryAction,
  trailingAction,
}: PropsWithChildren<{
  attachments: readonly ComposerAttachmentDraft[];
  headerBanner?: ReactNode;
  onAttachmentRemove: (id: string) => void;
  onAttachmentReplace?: ComposerAttachmentStore['replaceAttachment'];
  placeholder: string;
  secondaryAction?: ReactNode;
  trailingAction?: ReactNode;
}>) {
  const { draft } = useComposerState();
  const { isEditing } = useComposerPresentationState();
  const { inputRef } = useComposerMeta();
  const expansion = useComposerExpansion();
  // The board automatically attaches its focus; attachments alone must not open the editor.
  const active = isEditing || draft.length > 0 || (expansion?.state.isExpanded ?? false);
  const first = attachments[0];

  return (
    <>
      <ComposerEditorAccessories testID="painting-composer">
        {headerBanner ? (
          <Composer.Collapsible style={bannerRowStyle}>{headerBanner}</Composer.Collapsible>
        ) : null}
        {active && attachments.length > 0 ? (
          <Composer.Collapsible style={attachmentRowStyle}>
            <ComposerAttachmentStrip
              attachments={attachments}
              onAttachmentRemove={onAttachmentRemove}
              onAttachmentReplace={onAttachmentReplace}
            />
          </Composer.Collapsible>
        ) : null}
      </ComposerEditorAccessories>
      <ComposerEditor
        active={active}
        compactAccessory={
          first ? (
            <Pressable
              accessibilityLabel={first.name}
              accessibilityRole="button"
              className="size-8 overflow-hidden rounded-md bg-secondary active:opacity-70"
              hitSlop={6}
              onPress={() => inputRef.current?.focus()}
              testID="painting-composer-reference"
            >
              {first.status === 'ready' && first.uri ? (
                <Image
                  contentFit="cover"
                  source={first.uri}
                  style={{ height: '100%', width: '100%' }}
                />
              ) : null}
              {attachments.length > 1 ? (
                <View className="absolute right-0 bottom-0 min-w-4 items-center rounded-tl-sm bg-foreground px-1">
                  <Text className="font-semibold text-[10px] text-background">
                    {attachments.length}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          ) : undefined
        }
        placeholder={placeholder}
        restingTrailingActionCount={1}
        testID="painting-composer"
      >
        {children}
        {secondaryAction ? (
          <Composer.EditorSecondary>{secondaryAction}</Composer.EditorSecondary>
        ) : null}
        <View className="ml-auto flex-row items-center gap-1.5" pointerEvents="box-none">
          {trailingAction ? (
            <Composer.EditorSecondary>{trailingAction}</Composer.EditorSecondary>
          ) : null}
          <Composer.Send testID="painting-composer-send" />
        </View>
      </ComposerEditor>
    </>
  );
}

const attachmentRowStyle = { paddingBottom: 8, paddingTop: 2 } as const;
const bannerRowStyle = { paddingBottom: 6, paddingTop: 2 } as const;
