import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import PinIcon from '@cherrystudio/app-icons/icons/pin';
import PinOffIcon from '@cherrystudio/app-icons/icons/pin-off';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { useThemeColor } from '../../utils/use-theme-color';
import { Surface } from '../surface';
import { Typography } from '../typography';

const POPOVER_MARGIN = 12;
const POPOVER_ESTIMATED_WIDTH = 220;

type MenuAction = { label: string; onPress: () => void };
type DockMenuProps = {
  target: { id: string; x: number; y: number };
  closeLabel: string;
  onClose: () => void;
} & (
  | { pin: MenuAction & { muted?: boolean }; moveLeft?: never; moveRight?: never; unpin?: never }
  | { pin?: never; moveLeft?: MenuAction; moveRight?: MenuAction; unpin?: MenuAction }
);

export function DockMenu({
  target,
  closeLabel,
  onClose,
  pin,
  moveLeft,
  moveRight,
  unpin,
}: DockMenuProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [foregroundColor, mutedForegroundColor] = useThemeColor(['foreground', 'muted-foreground']);

  const left = Math.max(
    POPOVER_MARGIN,
    Math.min(windowWidth - POPOVER_ESTIMATED_WIDTH - POPOVER_MARGIN, target.x - 90),
  );
  const top = Math.max(72, Math.min(windowHeight - 130, target.y - 68));

  const actions = pin
    ? [
        {
          action: pin,
          key: 'pin',
          Icon: PinIcon,
          muted: pin.muted,
          trailing: false,
          size: 15,
          box: pin.muted ? 'gap-1.5 px-3.5 opacity-60' : 'gap-1.5 px-3.5 active:opacity-70',
        },
      ]
    : [
        {
          action: moveLeft,
          key: 'move-left',
          Icon: ChevronLeftIcon,
          muted: false,
          trailing: false,
          size: 14,
          box: 'gap-1 px-2.5 active:opacity-70',
        },
        {
          action: moveRight,
          key: 'move-right',
          Icon: ChevronRightIcon,
          muted: false,
          trailing: true,
          size: 14,
          box: 'gap-1 px-2.5 active:opacity-70',
        },
        {
          action: unpin,
          key: 'unpin',
          Icon: PinOffIcon,
          muted: false,
          trailing: false,
          size: 15,
          box: 'gap-1.5 px-3 active:opacity-70',
        },
      ];
  if (!actions.some(({ action }) => action)) return null;

  return (
    <>
      <Pressable
        accessibilityLabel={closeLabel}
        className="absolute inset-0 z-40"
        onPress={onClose}
        testID="nav-pin-popover-backdrop"
      />
      <View className="absolute z-50" style={{ left, top }}>
        <Surface interactive shape="pill">
          <View className="flex-row items-center gap-1 p-1.5" testID="nav-pin-popover">
            {actions.map(({ action, key, Icon, muted, trailing, size, box }) => {
              if (!action) return null;
              const icon = (
                <Icon color={muted ? mutedForegroundColor : foregroundColor} size={size} />
              );
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  className={`flex-row items-center rounded-full py-2 ${box}`}
                  onPress={() => {
                    action.onPress();
                    onClose();
                  }}
                  testID={`nav-popover-${key}-${target.id}`}
                >
                  {!trailing ? icon : null}
                  <Typography.Caption emphasis="medium" tone={muted ? 'muted' : 'default'}>
                    {action.label}
                  </Typography.Caption>
                  {trailing ? icon : null}
                </Pressable>
              );
            })}
          </View>
        </Surface>
      </View>
    </>
  );
}
