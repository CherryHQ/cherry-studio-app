import {
  Button,
  ActivityDot,
  CapacityMeter,
  EmptyIllustration,
  NoticeLine,
  PlaybackWaveform,
  ProgressBar,
  ProgressTrack,
  RecoveryNotice,
  Spinner,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Progress' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const KnownAndPending: Story = {
  render: () => (
    <ContentStack gap="item">
      <ProgressBar label="Downloading" percent={43} />
      <ProgressBar label="Connecting" percent={null} />
      <ProgressTrack percent={72} />
      <ProgressBar label="Updating" layout="panel" preparingLabel="Preparing" percent={null} />
      <ProgressBar label="Updating" layout="panel" preparingLabel="Preparing" percent={63} />
    </ContentStack>
  ),
};

export const Activity: Story = {
  render: () => (
    <ContentStack gap="item">
      <Inline gap="item">
        <PlaybackWaveform playing />
        <PlaybackWaveform playing={false} />
        <ActivityDot active />
        <ActivityDot.Recording />
        <ActivityDot tone="muted" />
        <Spinner size="sm" color="foreground" />
        <CapacityMeter.Arc ratio={0.82} severity="warning" />
      </Inline>
      <CapacityMeter
        ratio={1.1}
        label="110%"
        caption="200 MB"
        unavailableLabel="Unavailable"
        severity="error"
      />
      <CapacityMeter label="—" caption="200 MB" unavailableLabel="Unavailable" />
    </ContentStack>
  ),
};

export const Recovery: Story = {
  render: () => (
    <ContentStack gap="item">
      <EmptyIllustration scene="connection" size="panel" />
      <NoticeLine tone="warning" text="Some data may be incomplete." />
      <RecoveryNotice
        variant="inline"
        message="Offline"
        retry={{ label: 'Retry', onPress: fn() }}
      />
      <RecoveryNotice
        variant="banner"
        message="History unavailable"
        retry={{ label: 'Retry', loading: true, onPress: fn() }}
      />
      <RecoveryNotice
        variant="actions"
        placement="drawer"
        message="Offline"
        actions={
          <Button size="sm" variant="ghost" onPress={fn()}>
            Reconnect
          </Button>
        }
      />
      <RecoveryNotice variant="error" message="Check the address and try again." />
    </ContentStack>
  ),
};
