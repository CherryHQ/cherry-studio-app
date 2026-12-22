import {
  TranscriptList,
  TranscriptSelection,
  type TranscriptListHandle,
  Typography,
  type TranscriptAnchor,
  type TranscriptMemory,
} from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useRef, useState } from 'react';

const meta = { title: 'Components/Transcript list' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const messages = Array.from({ length: 45 }, (_, index) => ({
  id: String(index + 1),
  role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
  body: index % 2 === 0 ? `Question ${index / 2 + 1}` : 'Longer response. '.repeat(24),
}));
type Item = (typeof messages)[number];
const keyExtractor = (item: Item) => item.id;
const renderRow = (item: Item) => (
  <Typography.Body align={item.role === 'user' ? 'right' : undefined}>{item.body}</Typography.Body>
);
const same = (previous: Item, next: Item) => previous === next;
const type = (item: Item) => item.role;
const eligible = () => true;
function Example({ selection }: { selection: boolean }) {
  const [memory] = useState<TranscriptMemory>(() => {
    const anchors = new Map<string, TranscriptAnchor>([['example', { key: '21', offset: 0 }]]);
    return {
      read: (key) => anchors.get(key),
      write: (key, anchor) => {
        anchors.set(key, anchor);
      },
    };
  });
  const listRef = useRef<TranscriptListHandle>(null);
  const [selected, setSelected] = useState(() => new Set(['21', '22']));
  const selectMessages = (ids: readonly string[], value: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (value) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };
  const isSelected = (id: string) => selected.has(id);
  const toggleMessage = (id: string) => selectMessages([id], !isSelected(id));
  return (
    <TranscriptSelection
      listRef={listRef}
      topInset={16}
      bottomInset={24}
      controls={
        selection ? { blocked: false, isSelected, toggleMessage, selectMessages } : undefined
      }
    >
      <TranscriptList
        ref={listRef}
        extraData={selected}
        dataKey="example"
        memory={memory}
        messages={messages}
        selection={selection}
        itemsAreEqual={same}
        getItemType={type}
        keyExtractor={keyExtractor}
        renderRow={
          selection
            ? (item) => (
                <TranscriptSelection.Row
                  id={item.id}
                  role={item.role}
                  disabled={false}
                  selected={isSelected(item.id)}
                  label={item.body}
                  hasPrevious={item.id !== '1'}
                  previousSelected={isSelected(String(Number(item.id) - 1))}
                  nextSelected={isSelected(String(Number(item.id) + 1))}
                  onToggle={toggleMessage}
                >
                  {renderRow(item)}
                </TranscriptSelection.Row>
              )
            : renderRow
        }
        shouldRestorePosition={eligible}
        scrollToBottomLabel="Latest"
        contentBottomInset={24}
        contentTopInset={16}
      />
    </TranscriptSelection>
  );
}
export const SavedPosition: Story = { render: () => <Example selection={false} /> };
export const SelectionGutter: Story = { render: () => <Example selection /> };
