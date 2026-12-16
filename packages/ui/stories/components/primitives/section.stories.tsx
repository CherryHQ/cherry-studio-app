import BellIcon from '@cherrystudio/app-icons/icons/bell';
import CircleUserRoundIcon from '@cherrystudio/app-icons/icons/circle-user-round';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import PaletteIcon from '@cherrystudio/app-icons/icons/palette';
import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import { Badge, Button, Section, ValueRow } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { fn } from 'storybook/test';
import { ScopedTheme } from 'uniwind';

const themes = [
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
] as const;

function ThemePreview({ label, theme }: { label: string; theme: 'dark' | 'light' }) {
  const [language, setLanguage] = useState('System');
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);

  return (
    <ScopedTheme theme={theme}>
      <View className="gap-6 bg-background p-4">
        <Text className="text-lg font-semibold text-foreground">{label}</Text>

        <Section title="Connections">
          <Section.IdentityItem
            accessibilityLabel="Personal account, OAuth, Connected"
            description="Connected"
            label="Personal account"
            labelAccessory={<Badge label="OAuth" />}
            leading={<CircleUserRoundIcon className="size-5 text-primary" />}
            onPress={fn()}
          />
          <Section.IdentityItem
            accessibilityLabel="Mobile, Paired"
            label="Mobile"
            onPress={fn()}
            prominence="strong"
            showChevron
            trailing={<Badge.Status label="Paired" />}
          />
        </Section>
        <ValueRow.Summary>
          <ValueRow label="Documents" value="12" variant="compact" />
          <ValueRow label="Size" value="3.5 MB" variant="compact" />
        </ValueRow.Summary>
        <ValueRow label="Total" value="42,922" variant="overview" />
        <ValueRow label="Record" selectable value="27ab-2026-51be-07a-29771a3" variant="detail" />

        <Section>
          <Section.Header title="General" />
          <Section.Item
            label="Appearance"
            leading={<PaletteIcon className="size-5 text-primary" />}
            onPress={fn()}
          />
          <Section.Item
            label="Account"
            leading={<CircleUserRoundIcon className="size-5 text-primary" />}
            onPress={fn()}
          />
          <Section.SelectItem
            label="Language"
            leading={<InfoIcon className="size-5 text-primary" />}
            onPress={() => setLanguage((current) => (current === 'System' ? 'English' : 'System'))}
            value={language}
          />
          <Section.SwitchItem
            label="Notifications"
            leading={<BellIcon className="size-5 text-primary" />}
            onValueChange={setNotificationsEnabled}
            value={notificationsEnabled}
          />
        </Section>

        <Section footer="Version information is read-only.">
          <Section.Header title="About">
            <Button size="sm" variant="ghost">
              View all
            </Button>
          </Section.Header>
          <Section.Item
            description="Build 2026.08.05"
            label="Cherry Studio"
            leading={<InfoIcon className="size-5 text-primary" />}
            trailing={<Text className="text-base text-muted-foreground">0.2</Text>}
          />
          <Section.Item density="compact" label="Compact row" />
          <Section.Item density="comfortable" disabled label="Comfortable row" onPress={fn()} />
        </Section>

        <Section>
          <Section.Item
            destructive
            label="Delete account"
            leading={<Trash2Icon className="size-5 text-destructive" />}
            onPress={fn()}
            showChevron={false}
          />
        </Section>

        <Section separators={false} title="Borderless grouped cards">
          <Section.Item
            label="Tokens used"
            trailing={<Text className="text-muted-foreground">12.4k</Text>}
          />
          <Section.Item
            label="Plan tier"
            trailing={<Text className="text-muted-foreground">Pro</Text>}
          />
        </Section>

        <Section variant="plain" title="Plain rows">
          <Section.Item label="Terms of service" onPress={fn()} />
          <Section.Item label="Privacy policy" onPress={fn()} />
        </Section>
      </View>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Components/Primitives/Section',
  component: Section,
  decorators: [
    (Story) => (
      <ScrollView
        className="flex-1"
        contentContainerClassName="flex-grow gap-4"
        contentInsetAdjustmentBehavior="automatic"
      >
        <Story />
      </ScrollView>
    ),
  ],
} satisfies Meta<typeof Section>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  render: () => (
    <View className="gap-4">
      {themes.map((theme) => (
        <ThemePreview key={theme.value} label={theme.label} theme={theme.value} />
      ))}
    </View>
  ),
};
