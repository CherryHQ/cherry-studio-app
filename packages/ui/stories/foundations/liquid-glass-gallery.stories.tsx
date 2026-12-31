import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import {
  Accordion,
  BottomTabBar,
  type BottomTabBarItem,
  Button,
  ButtonGroup,
  type ButtonStatusValue,
  RollingNumber,
  SearchField,
  SlideToConfirm,
  type SlideToConfirmState,
  Slider,
  Switch,
  Tabs,
} from '@cherrystudio/ui/components';
import { Surface } from '@cherrystudio/ui/materials';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { FoundationPage, Group, ThemeSplit } from './showcase';

const statusCycle: readonly ButtonStatusValue[] = ['idle', 'pending', 'success', 'error'];
type GalleryDockTab = 'chat' | 'agents' | 'library' | 'more';

const galleryDockItems: readonly BottomTabBarItem<GalleryDockTab>[] = [
  {
    accessibilityLabel: 'Chat',
    renderIcon: ({ isActive }) => (
      <SparklesIcon
        className={isActive ? 'size-5 text-foreground' : 'size-5 text-muted-foreground'}
      />
    ),
    value: 'chat',
  },
  {
    accessibilityLabel: 'Agents',
    renderIcon: ({ isActive }) => (
      <CopyIcon className={isActive ? 'size-5 text-foreground' : 'size-5 text-muted-foreground'} />
    ),
    value: 'agents',
  },
  {
    accessibilityLabel: 'Library',
    renderIcon: ({ isActive }) => (
      <ShareIcon className={isActive ? 'size-5 text-foreground' : 'size-5 text-muted-foreground'} />
    ),
    value: 'library',
  },
  {
    accessibilityLabel: 'More',
    renderIcon: ({ isActive }) => (
      <EllipsisIcon
        className={isActive ? 'size-5 text-foreground' : 'size-5 text-muted-foreground'}
      />
    ),
    value: 'more',
  },
];

function GalleryContent() {
  const [hugTab, setHugTab] = useState<'chat' | 'agents' | 'models'>('chat');
  const [fillTab, setFillTab] = useState<'day' | 'week' | 'month'>('week');
  const [pillTab, setPillTab] = useState<'skills' | 'agents'>('skills');
  const [dockTab, setDockTab] = useState<GalleryDockTab>('chat');
  const [tokens, setTokens] = useState(1284);
  const [buttonStatus, setButtonStatus] = useState<ButtonStatusValue>('idle');
  const [slideState, setSlideState] = useState<SlideToConfirmState>('idle');
  const [lensSwitch, setLensSwitch] = useState(true);
  const [lensSlider, setLensSlider] = useState(64);
  const [glassQuery, setGlassQuery] = useState('');

  const cycleButtonStatus = () => {
    const next = statusCycle[(statusCycle.indexOf(buttonStatus) + 1) % statusCycle.length];
    setButtonStatus(next);
  };

  const handleSlideConfirm = () => {
    setSlideState('pending');
    setTimeout(() => {
      setSlideState('success');
    }, 800);
  };

  return (
    <View className="gap-7">
      <Group
        hint="Shared chrome capsule with localized press feedback and hairline separators."
        title="1. ButtonGroup"
      >
        <View className="flex-row flex-wrap items-center gap-3">
          <ButtonGroup accessibilityLabel="Message toolbar">
            <ButtonGroup.Item icon={<CopyIcon />} onPress={() => undefined}>
              Copy
            </ButtonGroup.Item>
            <ButtonGroup.Separator />
            <ButtonGroup.Item
              accessibilityLabel="Share"
              icon={<ShareIcon />}
              onPress={() => undefined}
            />
            <ButtonGroup.Separator />
            <ButtonGroup.Item
              accessibilityLabel="More"
              icon={<EllipsisIcon />}
              onPress={() => undefined}
            />
          </ButtonGroup>

          <ButtonGroup accessibilityLabel="Quick model actions" shape="rounded" size="sm">
            <ButtonGroup.Item icon={<SparklesIcon />} onPress={() => undefined}>
              Refine
            </ButtonGroup.Item>
            <ButtonGroup.Separator />
            <ButtonGroup.Item icon={<CheckIcon />} onPress={() => undefined}>
              Accept
            </ButtonGroup.Item>
          </ButtonGroup>
        </View>
      </Group>

      <Group
        hint="Horizontal pan confirmation with drag lens highlight and controlled pending/success/error states."
        title="2. SlideToConfirm"
      >
        <View className="gap-2">
          <SlideToConfirm
            confirmAccessibilityLabel="Confirm action"
            errorLabel="Retry reset"
            label="Slide to confirm action"
            onConfirm={handleSlideConfirm}
            pendingLabel="Applying changes..."
            retryAccessibilityLabel="Retry confirming action"
            state={slideState}
            successLabel="Confirmed"
          />
          {slideState !== 'idle' ? (
            <View className="items-end">
              <Button onPress={() => setSlideState('idle')} size="xs" variant="ghost">
                Reset slider
              </Button>
            </View>
          ) : null}
        </View>
      </Group>

      <Group
        hint="Directional number rolling with tabular figures while non-numeric suffixes stay stable."
        title="3. RollingNumber"
      >
        <View className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3 border-continuous">
          <View className="gap-0.5">
            <Text className="text-xs text-muted-foreground">Context tokens</Text>
            <RollingNumber className="font-semibold text-2xl text-foreground" value={tokens} />
          </View>
          <View className="flex-row gap-2">
            <Button
              onPress={() => setTokens((n) => Math.max(0, n - 37))}
              size="sm"
              variant="secondary"
            >
              -37
            </Button>
            <Button onPress={() => setTokens((n) => n + 185)} size="sm" variant="secondary">
              +185
            </Button>
          </View>
        </View>
      </Group>

      <Group
        hint="In-place MorphSlot transition across idle -> pending -> success -> error."
        title="4. Button.Status"
      >
        <View className="flex-row flex-wrap items-center gap-3">
          <Button.Status
            labels={{
              error: 'Retry sync',
              idle: 'Sync workspace',
              pending: 'Syncing...',
              success: 'Synced',
            }}
            onPress={cycleButtonStatus}
            shape="pill"
            status={buttonStatus}
          />
          <Button onPress={cycleButtonStatus} size="sm" variant="secondary">
            {`Next state (${buttonStatus})`}
          </Button>
        </View>
      </Group>

      <Group
        hint="Dual-axis translateX + width springs across unequal hug segments and full-width fill tabs."
        title="5. Tabs (Segmented Hug/Fill & Pill)"
      >
        <View className="gap-3">
          <Tabs
            items={[
              { label: 'Chat', value: 'chat' },
              { label: 'Assistants', value: 'agents' },
              { label: 'Models', value: 'models' },
            ]}
            layout="hug"
            onValueChange={setHugTab}
            value={hugTab}
            variant="segmented"
          />
          <Tabs
            items={[
              { label: 'Day', value: 'day' },
              { label: 'Week', value: 'week' },
              { label: 'Month', value: 'month' },
            ]}
            onValueChange={setFillTab}
            value={fillTab}
            variant="segmented"
          />
          <Tabs
            items={[
              { label: 'Skills', value: 'skills' },
              { label: 'Agents', value: 'agents' },
            ]}
            layout="hug"
            onValueChange={setPillTab}
            value={pillTab}
            variant="pill"
          />
        </View>
      </Group>

      <Group
        hint="Chrome pills when collapsed, calm reading surface when expanded."
        title="6. Accordion"
      >
        <Accordion defaultValue="optics" type="single" variant="pills">
          <Accordion.Item value="optics">
            <Accordion.Trigger subtitle="Chrome rim + quiet reading surface">
              Optical Restraint
            </Accordion.Trigger>
            <Accordion.Content>
              <Text className="text-sm text-muted-foreground">
                Interactive chrome carries subtle surface contrast and motion while expanded reading
                prose stays flat and high-contrast.
              </Text>
            </Accordion.Content>
          </Accordion.Item>
          <Accordion.Item value="motion">
            <Accordion.Trigger subtitle="UI-thread disclosure height animation">
              Interruptible Motion
            </Accordion.Trigger>
            <Accordion.Content>
              <Text className="text-sm text-muted-foreground">
                Reuses DisclosureContent height measurement and settles without idle redraws.
              </Text>
            </Accordion.Content>
          </Accordion.Item>
        </Accordion>
      </Group>

      <Group
        hint="Shared compact dock with cross-platform Skia SkSL local loupe lens on iOS and Android."
        title="7. BottomTabBar"
      >
        <View className="rounded-full border border-border-subtle bg-background py-1">
          <BottomTabBar
            accessibilityLabel="Demo dock"
            items={galleryDockItems}
            onValueChange={setDockTab}
            value={dockTab}
          />
        </View>
      </Group>

      <Group
        hint="Surface material tiers (frosted / clear / tinted) grouped with Surface.Group (native GlassContainer on iOS 26+)."
        title="8. Surface Materials & Group"
      >
        <Surface.Group className="flex-row flex-wrap items-center gap-2.5" spacing={8}>
          <Surface interactive material="frosted" shape="pill" tone="chrome">
            <View className="h-10 justify-center px-3.5">
              <Text className="font-medium text-xs text-foreground">Frosted</Text>
            </View>
          </Surface>
          <Surface interactive material="clear" shape="pill" tone="chrome">
            <View className="h-10 justify-center px-3.5">
              <Text className="font-medium text-xs text-foreground">Clear Lens</Text>
            </View>
          </Surface>
          <Surface interactive material="tinted" shape="pill" tone="chrome">
            <View className="h-10 justify-center px-3.5">
              <Text className="font-medium text-xs text-foreground">Tinted</Text>
            </View>
          </Surface>
        </Surface.Group>
      </Group>

      <Group
        hint="Android Switch & Slider bloom into transient clear Skia lenses during interaction; iOS 26+ uses native SwiftUI Liquid Glass."
        title="9. Switch & Slider Lenses"
      >
        <View className="gap-4 rounded-2xl border border-border bg-card p-4 border-continuous">
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-foreground">Interactive refraction switch</Text>
            <Switch
              accessibilityLabel="Interactive refraction switch"
              onValueChange={setLensSwitch}
              value={lensSwitch}
            />
          </View>
          <Slider
            accessibilityLabel="Interactive refraction slider"
            max={100}
            min={0}
            onValueChange={setLensSlider}
            step={1}
            value={lensSlider}
          />
        </View>
      </Group>

      <Group
        hint="Optional glass SearchField capsule with animated clear droplet reveal."
        title="10. SearchField (glass)"
      >
        <SearchField
          accessibilityLabel="Search glass demo"
          clearAccessibilityLabel="Clear search"
          onChangeText={setGlassQuery}
          placeholder="Search commands, models..."
          value={glassQuery}
          variant="glass"
        />
      </Group>
    </View>
  );
}

const meta = {
  title: 'Foundations/Liquid Glass Gallery',
  decorators: [
    (Story) => (
      <FoundationPage>
        <Story />
      </FoundationPage>
    ),
  ],
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const LightAndDark: Story = {
  render: () => (
    <ThemeSplit>
      <GalleryContent />
    </ThemeSplit>
  ),
};

export const LightOnly: Story = {
  render: () => (
    <View className="bg-background px-4 py-6">
      <GalleryContent />
    </View>
  ),
};
