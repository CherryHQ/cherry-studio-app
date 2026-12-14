import { MediaBoard, type MediaBoardProps } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Media board' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const graph: MediaBoardProps['graph'] = {
  nodes: [
    {
      id: '1',
      source: true,
      card: {
        accessibilityLabel: 'River',
        aspectRatio: 1.5,
        detail: 'Source',
        thumbnail: { uri: 'https://picsum.photos/id/1015/480/320', recyclingKey: 'river' },
      },
    },
    {
      id: '2',
      card: {
        accessibilityLabel: 'Harbor',
        aspectRatio: 0.75,
        sequence: 1,
        caption: 'Vertical composition, early morning',
        thumbnail: {
          uri: 'https://picsum.photos/id/1016/360/480',
          recyclingKey: 'harbor',
          count: 2,
        },
      },
    },
    {
      id: '3',
      card: {
        accessibilityLabel: 'Pending',
        state: 'pending',
        detail: 'Rendering',
        sequence: 2,
        aspectRatio: 1,
      },
    },
    {
      id: '4',
      card: {
        accessibilityLabel: 'Unavailable',
        state: 'error',
        detail: 'Try again',
        sequence: 3,
        aspectRatio: 1,
      },
    },
  ],
  edges: [
    { from: '1', to: '2' },
    { from: '2', to: '3' },
    { from: '2', to: '4' },
  ],
};
function Demo() {
  const [selectedId, select] = useState<string | null>('2');
  return (
    <View className="h-[80vh]">
      <MediaBoard
        active
        graph={graph}
        labels={{
          openHint: 'Open',
          inspectCaption: 'Show caption',
          copyCaptionHint: 'Copy caption',
        }}
        selectedId={selectedId}
        onActivate={select}
        onCopyCaption={fn()}
        onInspectCaption={fn()}
        onClearSelection={() => select(null)}
      />
    </View>
  );
}
export const Branches: Story = { render: () => <Demo /> };
