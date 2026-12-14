import {
  Button,
  Gallery,
  ParameterTrigger,
  type GalleryCardProps,
  Typography,
} from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/Gallery' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const items = ['River', 'Bridge', 'Trail', 'Mountain', 'Island'].map((title, index) => ({
  title,
  id: String(index),
  preview: { uri: `https://picsum.photos/id/${1015 + index}/480/320` },
}));
function Example({ wide = false }: { wide?: boolean }) {
  const [ids, setIds] = useState<ReadonlySet<string>>();
  const [title, setTitle] = useState('Recently opened');
  const select = (id: string) =>
    setIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <Gallery
      header={
        <Gallery.Strip
          wide={wide}
          items={items}
          title="Inspiration"
          getLabel={(item) => item.title}
          onOpen={(id) => setTitle(items[Number(id)].title)}
        />
      }
      wide={wide}
      bottomInset={0}
      items={items}
      title={title}
      empty={<Typography.Body>No items</Typography.Body>}
      keyExtractor={(item) => item.id}
      getCard={(item): GalleryCardProps => ({
        title: item.title,
        meta: 'November',
        active: true,
        cells: items
          .slice(Number(item.id))
          .map((image) => ({ key: image.id, kind: 'image', uri: image.preview.uri })),
        moreCount: Math.max(0, items.length - Number(item.id) - 3),
        menuLabel: 'More',
        selectLabel: 'Select',
        items: [{ id: 'select', label: 'Select', onPress: () => select(item.id) }],
        selected: ids?.has(item.id),
        onPress: () => (ids ? select(item.id) : setTitle(item.title)),
        onSelect: () => select(item.id),
      })}
      selection={
        ids
          ? {
              toggleLabel: ids.size === items.length ? 'Deselect all' : 'Select all',
              confirmLabel: 'Done',
              disabled: false,
              onToggleAll: () =>
                setIds(ids.size === items.length ? new Set() : new Set(items.map((i) => i.id))),
              onConfirm: () => setIds(undefined),
            }
          : undefined
      }
    />
  );
}
export const Compact: Story = { render: () => <Example /> };
export const Wide: Story = { render: () => <Example wide /> };

const stageItems = items.map((item, index) => ({
  ...item,
  category: index < 2 ? 'water' : 'land',
  summary: 'Choose a composition',
}));
function Stage() {
  const [opened, setOpened] = useState(false);
  return opened ? (
    <Gallery.Stage
      items={stageItems}
      categories={[
        { value: 'all', label: 'All' },
        { value: 'water', label: 'Water' },
        { value: 'land', label: 'Land' },
      ]}
      onClose={() => setOpened(false)}
      actionLabel="Details"
      backLabel="Back"
      renderPanel={(item) => <Details key={item.id} initial={item.title} />}
    />
  ) : (
    <Button onPress={() => setOpened(true)}>Browse</Button>
  );
}
export const StageAndDetails: Story = { render: () => <Stage /> };

function Details({ initial }: { initial: string }) {
  const [name, setName] = useState(initial);
  const [draft, setDraft] = useState<string>();
  const [wide, setWide] = useState(false);
  return (
    <Gallery.Form
      actions={
        <Inline gap="compact">
          <Gallery.Form.Choice
            label="Format"
            value={wide ? 'Landscape' : 'Square'}
            onPress={() => setWide(!wide)}
          />
          <ParameterTrigger
            variant="panel"
            summary={wide ? '3:2' : '1:1'}
            accessibilityLabel="Settings"
            invalid={!name}
            onPress={() => setWide(!wide)}
          />
        </Inline>
      }
    >
      <Gallery.Form.Row isFirst label="Title">
        <Gallery.Form.Field
          accessibilityLabel="Title"
          value={name}
          placeholder={initial}
          onChangeText={(value) => {
            setName(value);
            setDraft(undefined);
          }}
        />
      </Gallery.Form.Row>
      <Gallery.Form.Preview
        label="Preview"
        value={draft ?? name}
        onChangeText={setDraft}
        onReset={draft === undefined ? undefined : () => setDraft(undefined)}
        resetLabel="Reset"
      />
    </Gallery.Form>
  );
}
