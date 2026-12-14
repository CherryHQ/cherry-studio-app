import { PlaybackBar } from '@cherrystudio/ui/components';
import { ContentStack, PlaybackInsetProvider } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Playback' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Player({ preparing = false }: { preparing?: boolean }) {
  const [paused, setPaused] = useState(false);
  const [rate, setRate] = useState(1);
  return (
    <PlaybackBar
      title="Daily summary"
      statusLine={preparing ? 'Preparing' : paused ? 'Paused' : 'Playing'}
      phase={preparing ? 'preparing' : paused ? 'paused' : 'playing'}
      progressPercent={preparing ? undefined : 42}
      rate={{
        label: 'Playback speed',
        value: `${rate}×`,
        items: [0.75, 1, 1.25, 1.5, 2].map((speed) => ({
          id: String(speed),
          label: `${speed}×`,
          checked: rate === speed,
          onPress: () => setRate(speed),
        })),
      }}
      toggle={{ label: paused ? 'Resume' : 'Pause', onPress: () => setPaused(!paused) }}
      stop={{ label: 'Stop', onPress: fn() }}
      returnToSource={{ label: 'Open source', onPress: fn() }}
    />
  );
}
export const States: Story = {
  render: () => (
    <ContentStack gap="panel">
      <Player preparing />
      <Player />
    </ContentStack>
  ),
};
export const Floating: Story = {
  render: () => (
    <PlaybackInsetProvider>
      <ContentStack size="fill">
        <PlaybackBar.Overlay>
          <Player />
        </PlaybackBar.Overlay>
      </ContentStack>
    </PlaybackInsetProvider>
  ),
};
