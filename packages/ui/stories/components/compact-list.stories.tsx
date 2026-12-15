import { CompactList, IdentityAvatar, Button } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/CompactList' } satisfies Meta;
export default meta;
export const SelectionAndReview: StoryObj<typeof meta> = {
  render: function Review() {
    const [selected, setSelected] = useState(true);
    return (
      <ContentStack gap="group">
        <CompactList.Row
          accessibilityLabel="Example"
          avatar={<IdentityAvatar initial="E" accessibilityLabel="Example" size={24} />}
          label="Example"
          selection={{
            recyclingKey: 'e',
            isSelected: selected,
            onToggle: () => setSelected(!selected),
          }}
        />
        <CompactList.Warning
          message="One removed item"
          expandLabel="Review"
          collapseLabel="Hide"
          action={
            <Button variant="destructive" disabled>
              Remove
            </Button>
          }
        >
          <CompactList.Row
            accessibilityLabel="Archived"
            avatar={<IdentityAvatar initial="A" accessibilityLabel="Archived" size={24} />}
            label="Archived"
            struck
          />
        </CompactList.Warning>
      </ContentStack>
    );
  },
};
