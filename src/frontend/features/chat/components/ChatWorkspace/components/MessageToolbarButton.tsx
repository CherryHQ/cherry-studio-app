import AtSignIcon from '@cherrystudio/app-icons/icons/at-sign';
import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import LanguagesIcon from '@cherrystudio/app-icons/icons/languages';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import SplitIcon from '@cherrystudio/app-icons/icons/split';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import Volume2Icon from '@cherrystudio/app-icons/icons/volume-2';
import { Button, Glyph, Spinner } from '@cherrystudio/ui/components';
import { MorphSlot } from '@cherrystudio/ui/motion';

const icons = {
  copy: CopyIcon,
  check: CheckIcon,
  volume: Volume2Icon,
  stop: SquareIcon,
  retry: RotateCcwIcon,
  at: AtSignIcon,
  fork: SplitIcon,
  edit: PencilIcon,
  translate: LanguagesIcon,
  share: ShareIcon,
};

export type MessageToolbarAction = {
  id: string;
  icon: keyof typeof icons | 'spinner';
  label: string;
  tone?: 'muted' | 'default' | 'success' | 'primary';
  transition?: string;
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
  onPress: () => void;
};

export function MessageToolbarButton({
  action,
  messageId,
}: {
  action: MessageToolbarAction;
  messageId: string;
}) {
  const glyph =
    action.icon === 'spinner' ? (
      <Spinner
        accessibilityElementsHidden
        accessible={false}
        color="foreground"
        importantForAccessibility="no-hide-descendants"
        size="sm"
      />
    ) : (
      <Glyph icon={icons[action.icon]} size="message" tone={action.tone ?? 'muted'} />
    );
  return (
    <Button
      accessibilityLabel={action.label}
      accessibilityState={action.busy ? { busy: true } : undefined}
      disabled={action.disabled}
      icon={
        action.transition ? (
          <MorphSlot centered slotKey={action.transition} key={messageId}>
            {glyph}
          </MorphSlot>
        ) : (
          glyph
        )
      }
      onPress={action.onPress}
      size="xs"
      testID={action.testID}
      variant="ghost"
    />
  );
}
