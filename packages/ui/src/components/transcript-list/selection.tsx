import type { PropsWithChildren } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { SelectionFooter } from '../../layout/selection-footer';
import { BackgroundPressArea, BackgroundPressExclusion } from '../background-press';
import { Button } from '../button';
import { SelectionExcerpt } from '../selection-excerpt';
import { SelectionIndicator } from '../selection-indicator';
import { DragSelection, useTranscriptSelectionRow } from './drag-selection';
import type { TranscriptItem } from './types';

const COMPOSER_VISIBLE_STYLE = { opacity: 1 } as const;
const COMPOSER_HIDDEN_STYLE = { opacity: 0 } as const;

/** Preserve the draft and dock measurement while selection owns the bottom controls. */
function ComposerGuard({ children, hidden: isSelecting }: PropsWithChildren<{ hidden: boolean }>) {
  return (
    <View
      accessibilityElementsHidden={isSelecting}
      importantForAccessibility={isSelecting ? 'no-hide-descendants' : 'auto'}
      pointerEvents={isSelecting ? 'none' : 'box-none'}
      className="absolute inset-0"
      style={isSelecting ? COMPOSER_HIDDEN_STYLE : COMPOSER_VISIBLE_STYLE}
    >
      {children}
    </View>
  );
}

function Footer({
  onHeightChange,
  disabled,
  applying,
  selectingAll,
  onToggleAll,
  onConfirm,
  toggleLabel,
  confirmLabel,
}: {
  onHeightChange: (height: number) => void;
  disabled: boolean;
  applying: boolean;
  selectingAll: boolean;
  onToggleAll: () => void;
  onConfirm: () => void;
  toggleLabel: string;
  confirmLabel: string;
}) {
  const { bottom } = useSafeAreaInsets();
  return (
    <SelectionFooter bottomInset={bottom} onHeightChange={onHeightChange} tone="transcript">
      <BackgroundPressExclusion>
        <Inline gap="item">
          <Button
            disabled={applying || selectingAll}
            loading={selectingAll}
            onPress={onToggleAll}
            variant="tonal"
            size="footer"
            shape="pill"
          >
            {toggleLabel}
          </Button>
          <ContentStack size="fill">
            <Button
              disabled={disabled || applying || selectingAll}
              loading={applying}
              onPress={onConfirm}
              size="footer"
              shape="pill"
            >
              {confirmLabel}
            </Button>
          </ContentStack>
        </Inline>
      </BackgroundPressExclusion>
    </SelectionFooter>
  );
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

export const TranscriptSelection = Object.assign(DragSelection, { Row, ComposerGuard, Footer });
