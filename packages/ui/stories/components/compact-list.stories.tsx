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
          accessibilityLabel="DeepSeek R1, deepseek/deepseek-r1:free"
          avatar={<IdentityAvatar initial="D" accessibilityLabel="DeepSeek R1" size={24} />}
          identifier="deepseek/deepseek-r1:free"
          label="DeepSeek R1"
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
            accessibilityLabel="Archived, vendor/archived-model-20250514"
            avatar={<IdentityAvatar initial="A" accessibilityLabel="Archived" size={24} />}
            identifier="vendor/archived-model-20250514"
            label="Archived"
            struck
          />
        </CompactList.Warning>
      </ContentStack>
    );
  },
};
