import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { SelectionFooter } from '../../layout/selection-footer';
import { BackgroundPressExclusion } from '../background-press';
import { Button } from '../button';

export type SelectionActionsProps = {
  disabled: boolean;
  toggleDisabled?: boolean;
  applying?: boolean;
  selectingAll?: boolean;
  onToggleAll: () => void;
  onConfirm: () => void;
  toggleLabel: string;
  confirmLabel: string;
};

export function SelectionActions({
  surface = 'page',
  onHeightChange,
  disabled,
  toggleDisabled,
  applying,
  selectingAll,
  onToggleAll,
  onConfirm,
  toggleLabel,
  confirmLabel,
}: SelectionActionsProps & {
  surface?: 'transcript' | 'page' | 'screen';
  onHeightChange: (height: number) => void;
}) {
  const { bottom, left, right } = useSafeAreaInsets();
  const blocked = Boolean(applying || selectingAll);
  const actions = (
    <Inline gap="item">
      <Button
        disabled={blocked || Boolean(toggleDisabled)}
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
          disabled={disabled || blocked}
          loading={applying}
          onPress={onConfirm}
          size="footer"
          shape="pill"
        >
          {confirmLabel}
        </Button>
      </ContentStack>
    </Inline>
  );
  return (
    <SelectionFooter
      bottomInset={bottom}
      sideInsets={surface === 'screen' ? { left, right } : undefined}
      onHeightChange={onHeightChange}
      tone={surface === 'transcript' ? 'transcript' : 'page'}
    >
      {surface === 'transcript' ? (
        <BackgroundPressExclusion>{actions}</BackgroundPressExclusion>
      ) : (
        actions
      )}
    </SelectionFooter>
  );
}
