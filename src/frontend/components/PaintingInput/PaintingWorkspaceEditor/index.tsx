import { Composer, useComposerExpansion, AttachmentTray } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { type PropsWithChildren, type ReactNode } from 'react';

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

import { selectHasDraft } from '../usePaintingReference';

/** Reference images stay compact until editing, then use the ordinary attachment area. */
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
          <AttachmentTray.Group collapsible>
            <ComposerAttachmentStrip
              attachments={attachments}
              onAttachmentRemove={onAttachmentRemove}
              onAttachmentReplace={onAttachmentReplace}
            />
          </AttachmentTray.Group>
        ) : null}
      </ComposerEditorAccessories>
      <ComposerEditor
        active={active}
        compactAccessory={
          first ? (
            <AttachmentTray.Reference
              label={first.name}
              uri={first.status === 'ready' ? first.uri : undefined}
              count={attachments.length}
              onPress={() => inputRef.current?.focus()}
              testID="painting-composer-reference"
            />
          ) : undefined
        }
        placeholder={placeholder}
        restingTrailingActionCount={trailingAction ? 2 : 1}
        testID="painting-composer"
      >
        <Inline gap="compact" size="remaining" onLayout={onLayout} pointerEvents="box-none">
          {children}
          <Composer.EditorSecondary>{secondaryAction}</Composer.EditorSecondary>
          <Composer.EditorTrailing layout="workspace">
            {trailingAction}
            <Composer.Send testID="painting-composer-send" />
          </Composer.EditorTrailing>
        </Inline>
      </ComposerEditor>
    </>
  );
}
