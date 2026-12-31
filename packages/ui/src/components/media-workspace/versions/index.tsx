import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { Image } from '@ui/components/image';
import { Spinner } from '@ui/components/loading/spinner';
import { Glyph } from '@ui/components/typography/glyph';
import { ContentStack } from '@ui/layout/content-stack';
import { useThemeColor } from '@ui/utils/use-theme-color';
import { Pressable, ScrollView, View } from 'react-native';

type Version = {
  id: string;
  label: string;
  thumbnail?: { uri: string; recyclingKey: string };
  state?: 'pending' | 'error';
};

/** A press navigates. Holding a neighboring version only previews it until release. */
export function Versions({
  parents,
  current,
  descendants,
  onFocus,
  onPreview,
}: {
  parents: readonly Version[];
  current?: Version;
  descendants: readonly Version[];
  onFocus: (id: string) => void;
  onPreview: (id: string | null) => void;
}) {
  if (parents.length === 0 && descendants.length === 0) return null;
  const cell = (node: Version, isCurrent = false) => (
    <VersionCell
      key={node.id}
      item={node}
      isCurrent={isCurrent}
      onLongPress={isCurrent ? undefined : () => onPreview(node.id)}
      onPress={isCurrent ? undefined : () => onFocus(node.id)}
      onPressOut={isCurrent ? undefined : () => onPreview(null)}
    />
  );
  return (
    <ContentStack align="center">
      <View className="max-w-full overflow-hidden rounded-2xl border-[0.5px] border-border-strong bg-card/95">
        <ScrollView
          contentContainerClassName="items-center gap-1.5 p-1.5"
          horizontal
          showsHorizontalScrollIndicator={false}
        >
          {parents.map((node) => cell(node))}
          {parents.length > 0 ? <Separator /> : null}
          {current ? cell(current, true) : null}
          {descendants.length > 0 ? <Separator /> : null}
          {descendants.map((node) => cell(node))}
        </ScrollView>
      </View>
    </ContentStack>
  );
}

function Separator() {
  return <Glyph icon={ChevronRightIcon} size="caption" tone="muted" />;
}

function VersionCell({
  isCurrent,
  item,
  onLongPress,
  onPress,
  onPressOut,
}: {
  isCurrent: boolean;
  item: Version;
  onLongPress?: () => void;
  onPress?: () => void;
  onPressOut?: () => void;
}) {
  const foreground = useThemeColor('foreground');
  const { thumbnail, label, state } = item;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole={onPress ? 'button' : 'image'}
      accessibilityState={{ selected: isCurrent }}
      className={
        isCurrent
          ? 'size-9 items-center justify-center overflow-hidden rounded-md border-2 border-border-selected'
          : 'size-9 items-center justify-center overflow-hidden rounded-md bg-secondary opacity-70 active:opacity-100'
      }
      delayLongPress={250}
      disabled={!onPress}
      onLongPress={onLongPress}
      onPress={onPress}
      onPressOut={onPressOut}
    >
      {thumbnail ? (
        <Image
          cachePolicy="memory-disk"
          contentFit="cover"
          recyclingKey={thumbnail.recyclingKey}
          source={thumbnail.uri}
          className="size-full"
        />
      ) : state === 'pending' ? (
        <Spinner color={foreground} size="sm" />
      ) : state === 'error' ? (
        <Glyph icon={CircleAlertIcon} tone="destructive" />
      ) : null}
    </Pressable>
  );
}
