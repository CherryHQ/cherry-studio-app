import ImageIcon from '@cherrystudio/app-icons/icons/image';
import { Glyph, ImageSelectionGrid, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/Image selection grid' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const ids = Array.from({ length: 17 }, (_, index) => String(index + 1));
function Picker() {
  const [selected, setSelected] = useState(new Set(['2', '7']));
  const all = selected.size === ids.length;
  return (
    <ImageSelectionGrid
      ids={ids}
      selected={selected}
      topInset={36}
      header={
        <Typography.SubsectionTitle align="center">
          {selected.size} selected
        </Typography.SubsectionTitle>
      }
      onToggle={(id) =>
        setSelected((previous) => {
          const next = new Set(previous);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        })
      }
      actions={{
        toggleLabel: all ? 'Deselect all' : 'Select all',
        confirmLabel: 'Confirm',
        disabled: !selected.size,
        onToggleAll: () => setSelected(new Set(all ? [] : ids)),
        onConfirm: () => setSelected(new Set()),
      }}
      getLabel={(index) => `Image ${index + 1}`}
      renderImage={(id) => (
        <ContentStack align="center" justify="center" gap="item">
          <Glyph icon={ImageIcon} size="preview" />
          <Typography.Body>{id}</Typography.Body>
        </ContentStack>
      )}
    />
  );
}

export const SelectMultiple: Story = { render: () => <Picker /> };
