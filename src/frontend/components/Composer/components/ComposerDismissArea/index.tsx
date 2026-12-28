import { BackgroundPressArea, useComposerExpansion } from '@cherrystudio/ui/components';
import { ConversationFrame } from '@cherrystudio/ui/layout';
import type { PropsWithChildren } from 'react';

import { useChatBackground } from '@/frontend/hooks/useChatBackground';

import {
  useComposerPresentationActions,
  useComposerPresentationState,
} from '../../context/ComposerProvider';

/** Recognition belongs to CherryUI; only the composer decides how editing ends. */
export function ComposerDismissArea({
  children,
  disabled,
  reading,
  testID,
}: PropsWithChildren<{ disabled?: boolean; reading: boolean; testID?: string }>) {
  const { photo } = useChatBackground();
  const { dismissInput } = useComposerPresentationActions();
  const { isEditing } = useComposerPresentationState();
  const isExpanded = useComposerExpansion()?.state.isPresented ?? false;

  return (
    <BackgroundPressArea
      fill
      accessibilityElementsHidden={isExpanded}
      importantForAccessibility={isExpanded ? 'no-hide-descendants' : 'auto'}
      disabled={disabled || !isEditing || isExpanded}
      mode="dismiss"
      onPress={dismissInput}
      testID={testID}
    >
      <ConversationFrame.Content photo={photo} reading={reading}>
        {children}
      </ConversationFrame.Content>
    </BackgroundPressArea>
  );
}
