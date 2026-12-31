import { BackgroundPressArea, BackgroundPressExclusion } from '@ui/components/background-press';
import { SelectionActions, type SelectionActionsProps } from '@ui/components/selection-actions';
import { SelectionExcerpt } from '@ui/components/selection-excerpt';
import { SelectionIndicator } from '@ui/components/selection-indicator';
import { ContentStack } from '@ui/layout/content-stack';
import { OverlayLayer } from '@ui/layout/overlay-layer';
import type { PropsWithChildren } from 'react';
import { Pressable, View } from 'react-native';

import { DragSelection, useTranscriptSelectionRow } from '../drag-selection';
import type { TranscriptItem } from '../types';

function Footer(props: SelectionActionsProps & { onHeightChange: (height: number) => void }) {
  return <SelectionActions {...props} surface="transcript" />;
}

function Row({
  id,
  role,
  disabled,
  selected,
  previousSelected,
  nextSelected,
  hasPrevious,
  measureDirectly,
  label,
  onToggle,
  children,
  testID,
}: PropsWithChildren<
  TranscriptItem & {
    disabled: boolean;
    selected: boolean;
    previousSelected?: boolean;
    nextSelected?: boolean;
    hasPrevious?: boolean;
    /** Timestamp rows contain a separator outside the selection region. */
    measureDirectly?: boolean;
    label: string;
    onToggle: (id: string) => void;
    testID?: string;
  }
>) {
  const { ref, onLayout } = useTranscriptSelectionRow(id, !disabled, measureDirectly);
  return (
    <View
      ref={ref}
      onLayout={onLayout}
      collapsable={false}
      className={
        role === 'user' && hasPrevious && !(selected && previousSelected) ? 'pt-1.5' : undefined
      }
    >
      <BackgroundPressArea
        disabled={disabled}
        onPress={() => onToggle(id)}
        className="flex-row py-3 pr-3 pl-1.5"
      >
        {selected ? (
          <View
            pointerEvents="none"
            className={`absolute inset-0 bg-secondary ${!previousSelected ? 'rounded-t-4xl' : ''} ${!nextSelected ? 'rounded-b-4xl' : ''}`}
          />
        ) : null}
        <BackgroundPressExclusion
          className={
            role === 'user' ? 'w-10 shrink-0 items-center pt-2' : 'w-10 shrink-0 items-center'
          }
        >
          <Pressable
            accessibilityLabel={label}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected, disabled }}
            disabled={disabled}
            hitSlop={8}
            onPress={() => onToggle(id)}
            testID={testID}
          >
            <SelectionIndicator disabled={disabled} selected={selected} />
          </Pressable>
        </BackgroundPressExclusion>
        <ContentStack size="remaining">
          {role === 'assistant' ? (
            <SelectionExcerpt selected={selected}>{children}</SelectionExcerpt>
          ) : (
            children
          )}
        </ContentStack>
      </BackgroundPressArea>
    </View>
  );
}

export const TranscriptSelection = Object.assign(DragSelection, {
  Row,
  ComposerGuard: OverlayLayer,
  Footer,
});
