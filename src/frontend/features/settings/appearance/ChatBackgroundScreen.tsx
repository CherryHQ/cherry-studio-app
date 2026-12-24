import ImagesIcon from '@cherrystudio/app-icons/icons/images';
import {
  Button,
  ConversationPreview,
  RadioGroup,
  Section,
  SidebarPreview,
  Slider,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useProductColorScheme } from '@cherrystudio/ui/utils';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { useChatHeaderHeight } from '@/frontend/appShell/layout';
import {
  useNavigationShellLayout,
  WIDE_RAIL_WIDTH,
} from '@/frontend/appShell/navigationShell/state';
import { useBackendModule } from '@/frontend/data';
import { useChatBackground, useSidebarBackground } from '@/frontend/hooks/useChatBackground';
import { useI18n } from '@/frontend/i18n';
import type { ChatBackgroundFraming } from '@/shared/contracts/profile';
import { CHERRY_AGENT_AVATAR } from '@/shared/data/types/agent';

import { SettingsScrollPage } from '../components/SettingsScrollPage';

type PhotoDraft = ChatBackgroundFraming & { uri: string; fileName?: string };
const initialFraming: ChatBackgroundFraming = { x: 0.5, y: 0.5, zoom: 1, intensity: 0.65 };

export default function ChatBackgroundScreen() {
  const saved = useChatBackground();
  return <BackgroundEditor saved={saved} applyTestID="chat-background-apply" />;
}

export function SidebarBackgroundScreen() {
  const [follow, setFollow] = useState<boolean>();
  const saved = useSidebarBackground(follow);
  const followsChat = follow ?? saved.followsChat;
  return (
    <BackgroundEditor
      saved={saved}
      sidebar={{ followsChat, changed: followsChat !== saved.followsChat, setFollow }}
      applyTestID="sidebar-background-apply"
    />
  );
}

function BackgroundEditor({
  saved,
  sidebar,
  applyTestID,
}: {
  saved: ReturnType<typeof useChatBackground>;
  sidebar?: { followsChat: boolean; changed: boolean; setFollow: (enabled: boolean) => void };
  applyTestID: string;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const router = useRouter();
  const navigation = useNavigation();
  const profile = useBackendModule('profile');
  const { shellMode, middleColumnWidth } = useNavigationShellLayout();
  const headerHeight = useChatHeaderHeight();
  const followsChat = sidebar?.followsChat ?? false;
  const colorScheme = useProductColorScheme();
  const [theme, setTheme] = useState(colorScheme);
  // Undefined follows the saved choice while it resolves. Null is an explicit, unsaved reset.
  const [draft, setDraft] = useState<PhotoDraft | null>();
  const [invalidUri, setInvalidUri] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const editingPhoto = !followsChat && draft !== undefined;
  const current = editingPhoto ? draft : saved.photo;
  const photo = current && current.uri !== invalidUri ? current : undefined;
  const missing =
    !photo && (Boolean(current) || (!editingPhoto && saved.hasSelection && !saved.isLoading));
  const canSave = (sidebar?.changed || editingPhoto) && (!editingPhoto || !missing) && !busy;
  const change = (patch: Partial<ChatBackgroundFraming>) => {
    if (!followsChat && photo && !pending.current) setDraft({ ...photo, ...patch });
  };

  async function choosePhoto() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        selectionLimit: 1,
        quality: 1,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset?.uri) throw new Error('Missing photo');
      setInvalidUri(undefined);
      setDraft({ ...initialFraming, uri: asset.uri });
    } catch {
      toast.show({ label: t('settings.chatBackground.unavailable'), variant: 'danger' });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function apply() {
    if (!canSave || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const save = sidebar ? profile.saveSidebarBackground : profile.saveChatBackground;
      if (sidebar && !editingPhoto) {
        await profile.saveSidebarBackground({ kind: 'follow-chat', enabled: followsChat });
      } else if (!draft) {
        await save({ kind: 'reset' });
      } else {
        const { uri, fileName, ...framing } = draft;
        await save(
          fileName
            ? { kind: 'adjust', fileName, framing }
            : { kind: 'replace', sourceUri: uri, framing },
        );
      }
      if (navigation.isFocused()) router.back();
    } catch {
      toast.show({
        label: sidebar
          ? t('settings.sidebarBackground.saveFailed')
          : t('settings.chatBackground.saveFailed'),
        variant: 'danger',
      });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <SettingsScrollPage
      gap="group"
      headerProps={{
        title: sidebar ? t('settings.sidebarBackground.title') : t('settings.chatBackground.title'),
        rightActions: [
          {
            type: 'label',
            key: 'apply',
            label: t('settings.chatBackground.apply'),
            disabled: !canSave,
            onPress: apply,
            testID: applyTestID,
          },
        ],
      }}
    >
      {sidebar ? (
        <SidebarPreview
          photo={photo}
          headerHeight={headerHeight}
          columnWidth={shellMode === 'wide-rail' ? middleColumnWidth : undefined}
          disabled={busy}
          onPositionChange={followsChat ? undefined : (x, y) => change({ x, y })}
          onError={() => setInvalidUri(photo?.uri)}
          labels={{
            light: t('settings.options.theme.light'),
            dark: t('settings.options.theme.dark'),
            brand: t('common.cherryStudio'),
            sessions: t('navigation.sessions'),
            newChat: t('navigation.newChatShort'),
            rows: [
              t('settings.sidebarBackground.walk'),
              t('settings.sidebarBackground.trip'),
              t('settings.sidebarBackground.notes'),
            ],
            move: t('settings.chatBackground.move'),
            done: t('common.done'),
          }}
        />
      ) : (
        <>
          <ContentStack gap="compact" align="center">
            <RadioGroup.Segments
              accessibilityLabel={t('settings.items.theme')}
              options={
                [
                  { value: 'light', label: t('settings.options.theme.light') },
                  { value: 'dark', label: t('settings.options.theme.dark') },
                ] as const
              }
              value={theme}
              onValueChange={(next) => {
                if (next) setTheme(next);
              }}
            />
          </ContentStack>
          <ConversationPreview
            navigationWidth={shellMode === 'wide-rail' ? WIDE_RAIL_WIDTH + middleColumnWidth : 0}
            showBottomDock={shellMode === 'compact-dock'}
            photo={photo}
            theme={theme}
            avatar={CHERRY_AGENT_AVATAR}
            disabled={busy}
            onPositionChange={(x, y) => change({ x, y })}
            onError={() => setInvalidUri(photo?.uri)}
            labels={{
              draft: t('settings.chatBackground.draft'),
              reading: t('settings.chatBackground.reading'),
              greeting: t('chat.draft.greeting'),
              name: t('agent.default.name'),
              placeholder: t('chat.inputPlaceholder'),
              question: t('settings.chatBackground.question'),
              answer: t('settings.chatBackground.answer'),
              move: t('settings.chatBackground.move'),
              done: t('common.done'),
            }}
          />
        </>
      )}
      {sidebar ? (
        <Section footer={followsChat ? t('settings.sidebarBackground.linked') : undefined}>
          <Section.SwitchItem
            label={t('settings.sidebarBackground.follow')}
            value={followsChat}
            onValueChange={(next) => {
              if (!pending.current) sidebar.setFollow(next);
            }}
            testID="sidebar-background-follow"
          />
        </Section>
      ) : null}
      {missing ? (
        <Typography.Description align="center">
          {t('settings.chatBackground.unavailable')}
        </Typography.Description>
      ) : null}
      {photo && !followsChat ? (
        <Section footer={t('settings.chatBackground.move')}>
          <Section.Item>
            <ContentStack
              gap="compact"
              size="fullWidth"
              collapsable={false}
              pointerEvents={busy ? 'none' : 'auto'}
            >
              <PhotoSlider
                label={t('settings.chatBackground.intensity')}
                value={photo.intensity}
                onChange={(intensity) => change({ intensity })}
                testID={sidebar ? 'sidebar-background-intensity' : 'chat-background-intensity'}
              />
              <PhotoSlider
                label={t('settings.chatBackground.zoom')}
                value={photo.zoom}
                min={100}
                max={300}
                onChange={(zoom) => change({ zoom })}
                testID={sidebar ? 'sidebar-background-zoom' : 'chat-background-zoom'}
              />
            </ContentStack>
          </Section.Item>
        </Section>
      ) : null}
      <ContentStack gap="compact">
        {!followsChat ? (
          <Inline gap="compact">
            <ContentStack size="remaining">
              <Button
                disabled={busy}
                icon={<ImagesIcon />}
                onPress={choosePhoto}
                shape="pill"
                testID={sidebar ? 'sidebar-background-choose' : 'chat-background-choose'}
                variant={photo ? 'secondary' : 'default'}
              >
                {photo ? t('settings.chatBackground.replace') : t('settings.chatBackground.choose')}
              </Button>
            </ContentStack>
            {saved.hasSelection && draft !== null ? (
              <ContentStack size="remaining">
                <Button
                  disabled={busy}
                  onPress={() => setDraft(null)}
                  testID={sidebar ? 'sidebar-background-reset' : 'chat-background-reset'}
                  variant="ghost"
                >
                  {t('settings.chatBackground.reset')}
                </Button>
              </ContentStack>
            ) : null}
          </Inline>
        ) : null}
        <Typography.Caption align="center">
          {t('settings.chatBackground.privacy')}
        </Typography.Caption>
      </ContentStack>
    </SettingsScrollPage>
  );
}

function PhotoSlider({
  label,
  value,
  min = 0,
  max = 100,
  onChange,
  testID,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
  testID: string;
}) {
  const { format } = useI18n();
  const percent = Math.round(value * 100);
  return (
    <ContentStack gap="detail">
      <Inline justify="between">
        <Typography.Compact>{label}</Typography.Compact>
        <Typography.Description format="numeric">
          {format.percent(percent / 100)}
        </Typography.Description>
      </Inline>
      <Slider
        accessibilityLabel={label}
        testID={testID}
        min={min}
        max={max}
        value={percent}
        onValueChange={(next) => onChange(next / 100)}
      />
    </ContentStack>
  );
}
