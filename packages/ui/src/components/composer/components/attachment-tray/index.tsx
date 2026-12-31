import XIcon from '@cherrystudio/app-icons/icons/x';
import { DisclosureContent } from '@ui/components/disclosure/disclosure-content';
import { Image } from '@ui/components/image';
import { Spinner } from '@ui/components/loading/spinner';
import type { PropsWithChildren, ReactNode } from 'react';
import {
  type GestureResponderEvent,
  Pressable,
  ScrollView,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { useResolveClassNames } from 'uniwind';

function Tray({ children }: PropsWithChildren) {
  return (
    <ScrollView
      alwaysBounceHorizontal={false}
      contentContainerClassName="gap-2 pr-1"
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

function Group({ children, collapsible }: PropsWithChildren<{ collapsible?: boolean }>) {
  return collapsible ? (
    <DisclosureContent contentClassName="pt-0.5 pb-2">{children}</DisclosureContent>
  ) : (
    <View className="gap-2 pb-2">{children}</View>
  );
}

function Pending({ name }: { name: string }) {
  return (
    <View
      accessibilityLabel={name}
      accessibilityState={{ busy: true }}
      accessible
      className="size-28 items-start justify-between gap-1 overflow-hidden rounded-2xl bg-secondary p-3"
    >
      <Spinner
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        size="sm"
      />
      <Text className="w-full shrink text-sm text-muted-foreground" numberOfLines={3}>
        {name}
      </Text>
    </View>
  );
}

function RemoveBadge({ onPress, label }: { onPress: () => void; label: string }) {
  // The badge is 28pt but the target is 44: the visible circle sits in the
  // tile's corner, and the slop that makes it tappable would otherwise cover
  // the image underneath it.
  const handlePress = (event: GestureResponderEvent) => {
    event.stopPropagation();
    onPress();
  };

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      className="absolute top-0 right-0 z-[1] size-11 active:opacity-70"
      onPress={handlePress}
    >
      <View className="absolute top-1.5 right-1.5 size-7 items-center justify-center rounded-full bg-constant-white">
        <XIcon className="size-4.5 text-constant-black" />
      </View>
    </Pressable>
  );
}

function Item({
  children,
  name,
  removeLabel,
  onRemove,
}: PropsWithChildren<{
  name?: string;
  onRemove: () => void;
  removeLabel: string;
}>) {
  return (
    <View accessibilityLabel={name}>
      {children}
      <RemoveBadge label={removeLabel} onPress={onRemove} />
    </View>
  );
}

/** The owning app supplies its native drop target and validates received payloads. */
function DropArea({
  children,
  hovered,
  renderTarget,
  highlightTestID,
}: PropsWithChildren<{
  hovered: boolean;
  renderTarget?: (props: { style: ViewStyle; children: ReactNode }) => ReactNode;
  highlightTestID?: string;
}>) {
  const style = useResolveClassNames('flex-1');
  if (!renderTarget) return <View style={style}>{children}</View>;
  return renderTarget({
    style,
    children: (
      <>
        {children}
        {hovered ? (
          <View
            className="absolute inset-0 z-10 border-2 border-selected bg-primary/10"
            pointerEvents="none"
            testID={highlightTestID}
          />
        ) : null}
      </>
    ),
  });
}

function Choices({ children }: PropsWithChildren) {
  return (
    <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerClassName="gap-2">
      {children}
    </ScrollView>
  );
}

function Reference({
  label,
  uri,
  count,
  onPress,
  testID,
}: {
  label: string;
  uri?: string;
  count: number;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      className="size-8 overflow-hidden rounded-md bg-secondary active:opacity-70"
      hitSlop={6}
      onPress={onPress}
      testID={testID}
    >
      {uri ? <Image contentFit="cover" source={uri} className="size-full" /> : null}
      {count > 1 ? (
        <View className="absolute right-0 bottom-0 min-w-4 items-center rounded-tl-sm bg-foreground px-1">
          <Text className="font-semibold text-[10px] text-background">{count}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}
export const AttachmentTray = Object.assign(Tray, {
  Group,
  Item,
  Pending,
  DropArea,
  Choices,
  Reference,
});
