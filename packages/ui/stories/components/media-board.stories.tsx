import { Typography, MediaBoard, type MediaBoardProps } from '@cherrystudio/ui/components';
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

function FreeformDemo() {
  const [selected, select] = useState<string | null>('1');
  const [items, setItems] = useState([
    { id: '1', x: 0, y: 0 },
    { id: '2', x: 276, y: 72 },
  ]);
  const [edges, setEdges] = useState([{ from: '1', to: '2' }]);
  return (
    <View className="h-[80vh]">
      <MediaBoard.Freeform
        selectedId={selected}
        nodes={items.map((item) => ({
          ...item,
          title: `Scene ${item.id}`,
          accessibilityLabel: `Scene ${item.id}`,
          preview: <Typography.Heading>{item.id}</Typography.Heading>,
          detail: 'Drag to move',
        }))}
        edges={edges}
        labels={{ openHint: 'Open', input: 'Choose input', output: 'Add output' }}
        onMove={(id, point) =>
          setItems((rows) => rows.map((item) => (item.id === id ? { ...item, ...point } : item)))
        }
        onPort={fn()}
        onActivate={select}
        onAdd={(point) => setItems((rows) => [...rows, { ...point, id: String(rows.length + 1) }])}
        onConnect={(from, to) => setEdges((rows) => [...rows, { from, to }])}
        onClearSelection={() => select(null)}
      />
    </View>
  );
}

export const Freeform: Story = { render: () => <FreeformDemo /> };
