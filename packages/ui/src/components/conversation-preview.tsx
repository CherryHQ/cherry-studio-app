import NavAgentsIcon from '@cherrystudio/app-icons/icons/nav-agents';
import NavChatFilledIcon from '@cherrystudio/app-icons/icons/nav-chat-filled';
import NavMoreIcon from '@cherrystudio/app-icons/icons/nav-more';
import NewConversationIcon from '@cherrystudio/app-icons/icons/new-conversation';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import SendIcon from '@cherrystudio/app-icons/icons/send';
import SidebarExpandIcon from '@cherrystudio/app-icons/icons/sidebar-expand';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { avatarMetrics } from '../layout/avatar-metrics';
import { layoutWidths } from '../layout/content-width';
import { resolveFloatingDockBottomPadding } from '../layout/dock-metrics';
import { ConversationPhoto, type ConversationPhotoSource } from '../materials/conversation-photo';
import { IdentityAvatar } from './avatar/identity-avatar';
import { BackgroundPreview, PreviewCanvas } from './background-preview';
import { Button } from './button';
import { getComposerBottomPadding } from './composer/utils/composer-dock-layout';
import { DockFade } from './navigation-dock/dock-fade';
import { Surface } from './surface';
import { Typography } from './typography';
import { Glyph } from './typography/glyph';

type Scene = 'draft' | 'reading';
type Labels = {
  draft: string;
  reading: string;
  greeting: string;
  name: string;
  question: string;
  answer: string;
  placeholder: string;
  move: string;
  done: string;
};

export type ConversationPreviewProps = {
  labels: Labels;
  avatar: string;
  theme: 'light' | 'dark';
  photo?: ConversationPhotoSource;
  /** Space occupied by the permanent navigation rail and sidebar. */
  navigationWidth: number;
  showBottomDock: boolean;
  disabled?: boolean;
  onPositionChange: (x: number, y: number) => void;
  onError: () => void;
};

/** Both samples use the same viewport and crop as a conversation on this device. */
export function ConversationPreview(props: ConversationPreviewProps) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return (
    <BackgroundPreview<Scene>
      scenes={[
        { key: 'draft', testID: 'chat-background-preview-draft' },
        { key: 'reading', testID: 'chat-background-preview-reading' },
      ]}
      labels={props.labels}
      frameWidth={Math.max(1, width - props.navigationWidth - insets.left - insets.right)}
      disabled={props.disabled}
      themeFor={() => props.theme}
    >
      {(scene, onClose) => <Sample {...props} scene={scene} onClose={onClose} />}
    </BackgroundPreview>
  );
}

function Sample({
  labels,
  showBottomDock,
  avatar,
  photo,
  theme,
  scene,
  onPositionChange,
  onError,
  onClose,
}: ConversationPreviewProps & { scene: Scene; onClose?: () => void }) {
  const { top, bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const topInset = top + (Platform.OS === 'ios' ? 2 : 8);
  const bottomInset = showBottomDock
    ? resolveFloatingDockBottomPadding(bottom, Platform.OS)
    : getComposerBottomPadding(bottom);
  const reading = scene === 'reading';
  const background = photo ? (
    <ConversationPhoto
      photo={photo}
      scene={scene}
      onError={onError}
      onPositionChange={onClose ? onPositionChange : undefined}
      moveLabel={labels.move}
    />
  ) : null;
  return (
    <PreviewCanvas
      className="bg-chat-background"
      background={background}
      expanded={Boolean(onClose)}
    >
      {/* Recreate scaled native glass when the preview changes appearance independently of iOS. */}
      <View
        key={theme}
        pointerEvents="box-none"
        className="absolute inset-0 gap-5"
        style={{ paddingTop: topInset, paddingBottom: showBottomDock ? 0 : bottomInset }}
      >
        <View className="flex-row items-center justify-between gap-2 px-4" pointerEvents="box-none">
          <View className="min-w-0 shrink flex-row items-center gap-2" pointerEvents="none">
            <Surface shape="circle" tone="chrome">
              <View className="size-11 items-center justify-center">
                <Glyph icon={SidebarExpandIcon} size="control" />
              </View>
            </Surface>
            <Surface shape="pill" tone="chrome" style={styles.identity}>
              <View className="flex-row items-center gap-2 px-3 py-2.5">
                <IdentityAvatar
                  accessibilityLabel={labels.name}
                  emoji={avatar}
                  size={avatarMetrics.author}
                />
                <Typography.Compact fit="shrink" emphasis="medium" numberOfLines={1}>
                  {labels.name}
                </Typography.Compact>
              </View>
            </Surface>
          </View>
          {onClose ? (
            <Button onPress={onClose} shape="pill" testID="chat-background-preview-done">
              {labels.done}
            </Button>
          ) : (
            <Surface shape="circle" tone="chrome">
              <View className="size-11 items-center justify-center">
                <Glyph icon={NewConversationIcon} size="control" />
              </View>
            </Surface>
          )}
        </View>
        <View
          className="w-full flex-1 self-center overflow-hidden px-4"
          style={styles.column}
          pointerEvents="none"
        >
          {reading ? (
            <View className="gap-5 pt-3">
              <View className="max-w-[85%] self-end rounded-3xl bg-chat-user px-4 py-3">
                <Typography.Body>{labels.question}</Typography.Body>
              </View>
              <View className="gap-2">
                <View className="flex-row items-center gap-2">
                  <IdentityAvatar accessibilityLabel={labels.name} emoji={avatar} size={24} />
                  <Typography.Compact emphasis="strong">{labels.name}</Typography.Compact>
                </View>
                <Typography.Body className="leading-7">{labels.answer}</Typography.Body>
              </View>
            </View>
          ) : (
            <View
              className="max-w-xs flex-1 items-center justify-center gap-6 self-center"
              style={{ paddingBottom: height > 520 ? topInset + 64 : 0 }}
            >
              <IdentityAvatar
                accessibilityLabel={labels.name}
                emoji={avatar}
                size={avatarMetrics.featured}
              />
              <Typography.SubsectionTitle align="center" emphasis="medium" numberOfLines={2}>
                {labels.greeting}
              </Typography.SubsectionTitle>
            </View>
          )}
        </View>
        <View className="w-full self-center px-4" style={styles.column} pointerEvents="none">
          <Surface shape="pill" tone="chrome">
            <View className="min-h-12.5 flex-row items-center gap-2.5 px-2.5">
              <View className="size-8 items-center justify-center rounded-full bg-secondary">
                <Glyph icon={PlusIcon} size="control" />
              </View>
              <Typography.Body fit="remaining" tone="muted" numberOfLines={1}>
                {labels.placeholder}
              </Typography.Body>
              <SendIcon className="size-8 text-foreground-disabled" />
            </View>
          </Surface>
          {showBottomDock ? (
            <View
              className="-mx-4 mt-3 flex-row justify-around"
              style={{ paddingBottom: bottomInset }}
            >
              <DockFade chat />
              <View className="h-11 w-18 items-center justify-center rounded-full bg-secondary">
                <Glyph icon={NavChatFilledIcon} size="action" />
              </View>
              <View className="h-11 w-18 items-center justify-center">
                <Glyph icon={NavAgentsIcon} size="action" />
              </View>
              <View className="h-11 w-18 items-center justify-center">
                <Glyph icon={NavMoreIcon} size="action" />
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </PreviewCanvas>
  );
}

const styles = StyleSheet.create({
  identity: { flexShrink: 1 },
  column: { maxWidth: layoutWidths.reading },
});
