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
  useComposerDraftSelector,
} from '@/frontend/components/Composer';
import type { ComposerAttachmentDraft } from '@/frontend/components/Composer/utils/composerAttachments';
import { useLayoutWidth } from '@/frontend/hooks/useLayoutWidth';

/** Reference images stay compact until editing, then use the ordinary attachment area. */
import { selectHasDraft } from './usePaintingReference';

export function PaintingWorkspaceEditor({
  attachments,
  children,
  onAttachmentRemove,
  onAttachmentReplace,
  placeholder,
  renderActions,
}: PropsWithChildren<{
  attachments: readonly ComposerAttachmentDraft[];
  onAttachmentRemove: (id: string) => void;
  onAttachmentReplace?: ComposerAttachmentStore['replaceAttachment'];
  placeholder: string;
  renderActions: (layout: { active: boolean; toolbarWidth: number }) => {
    secondaryAction: ReactNode;
    trailingAction?: ReactNode;
  };
}>) {
  const hasDraft = useComposerDraftSelector(selectHasDraft);
  const { isEditing } = useComposerPresentationState();
  const { inputRef } = useComposerMeta();
  const expansion = useComposerExpansion();
  // The board automatically attaches its focus; attachments alone must not open the editor.
  const active = isEditing || hasDraft || (expansion?.state.isExpanded ?? false);
  const first = attachments[0];
  const { onLayout, width: toolbarWidth } = useLayoutWidth();
  const { secondaryAction, trailingAction } = renderActions({ active, toolbarWidth });

  return (
    <>
      <ComposerEditorAccessories testID="painting-composer">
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
        restingTrailingActionCount={trailingAction ? 2 : 1}
        testID="painting-composer"
      >
        <View
          className="min-w-0 flex-1 flex-row items-center gap-2"
          onLayout={onLayout}
          pointerEvents="box-none"
        >
          {children}
          <Composer.EditorSecondary>{secondaryAction}</Composer.EditorSecondary>
          <View className="ml-auto flex-row items-center gap-2" pointerEvents="box-none">
            {trailingAction}
            <Composer.Send testID="painting-composer-send" />
          </View>
        </View>
      </ComposerEditor>
    </>
  );
}

const attachmentRowStyle = { paddingBottom: 8, paddingTop: 2 } as const;
