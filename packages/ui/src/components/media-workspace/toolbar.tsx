import ArrowLeftIcon from '@cherrystudio/app-icons/icons/arrow-left';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import PresentationIcon from '@cherrystudio/app-icons/icons/presentation';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Inline } from '../../layout/content-stack';
import { supportsLiquidGlass } from '../../materials/glass-capability';
import { useLiveReducedTransparency } from '../../transparency-preferences';
import { ActionMenu, type MenuItem } from '../menu';
import { Surface } from '../surface';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

type Destination = {
  title: string;
  accessibilityLabel: string;
  onPress?: () => void;
  testID?: string;
};

function Floating({
  back,
  destination,
  inPane,
  items,
  menuLabel,
  menuTestID,
  testID,
}: {
  back: { label: string; onPress: () => void; testID?: string };
  destination: Destination;
  inPane: boolean;
  items: readonly MenuItem[];
  menuLabel: string;
  menuTestID?: string;
  testID?: string;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="absolute right-0 left-0 flex-row items-center justify-between gap-2 px-4"
      pointerEvents="box-none"
      style={{ top: (inPane ? 0 : insets.top) + 8 }}
      testID={testID}
    >
      <Inline gap="compact" size="remaining" pointerEvents="box-none">
        <Surface interactive shape="circle" tone="chrome">
          <Pressable
            accessibilityLabel={back.label}
            accessibilityRole="button"
            className="size-11 items-center justify-center active:opacity-70"
            onPress={back.onPress}
            testID={back.testID}
          >
            <Glyph icon={ArrowLeftIcon} size="navigation" />
          </Pressable>
        </Surface>
        <View className="max-w-56 shrink items-start" pointerEvents="box-none">
          <Surface interactive shape="pill" tone="chrome">
            <Pressable
              accessibilityLabel={destination.accessibilityLabel}
              accessibilityRole="button"
              className="h-11 max-w-full flex-row items-center gap-1.5 px-3.5 active:opacity-70"
              disabled={!destination.onPress}
              onPress={destination.onPress}
              testID={destination.testID}
            >
              <Glyph icon={PresentationIcon} fixed />
              <Typography.Compact emphasis="strong" fit="compress" numberOfLines={1}>
                {destination.title}
              </Typography.Compact>
            </Pressable>
          </Surface>
        </View>
      </Inline>
      {items.length > 0 ? (
        <Surface interactive shape="circle" tone="chrome">
          <ActionMenu items={items}>
            <View
              accessibilityLabel={menuLabel}
              accessibilityRole="button"
              className="size-11 items-center justify-center"
              testID={menuTestID}
            >
              <Glyph icon={EllipsisIcon} size="navigation" />
            </View>
          </ActionMenu>
        </Surface>
      ) : null}
    </View>
  );
}

/** The system header already provides the background when its glass surface is available. */
function Title({ title, accessibilityLabel, onPress, testID }: Destination) {
  const reducedTransparency = useLiveReducedTransparency();
  return (
    <View className="max-w-56 items-start">
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        className={
          supportsLiquidGlass() && !reducedTransparency
            ? 'min-h-10 max-w-full flex-row items-center gap-1.5 rounded-full px-3 py-1 active:opacity-70'
            : 'max-w-full flex-row items-center gap-1.5 rounded-full bg-card/95 px-3.5 py-2 active:opacity-70'
        }
        disabled={!onPress}
        onPress={onPress}
        testID={testID}
      >
        <Glyph icon={PresentationIcon} tone="card" fixed />
        <Typography.Compact emphasis="strong" fit="compress" tone="card" numberOfLines={1}>
          {title}
        </Typography.Compact>
      </Pressable>
    </View>
  );
}

function Overview({ title, detail }: { title: string; detail: string }) {
  return (
    <View accessibilityRole="header" accessible className="max-w-56 items-center">
      <Typography.Body emphasis="strong" numberOfLines={1}>
        {title}
      </Typography.Body>
      <Typography.Caption>{detail}</Typography.Caption>
    </View>
  );
}

export const MediaToolbar = Object.assign(Floating, { Title, Overview });
