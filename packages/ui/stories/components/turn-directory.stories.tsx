import { TurnDirectory, useTurnDirectory, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';

const meta = { title: 'Components/Turn directory' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const rows = Array.from({ length: 10 }, (_, index) => ({
  id: String(index),
  preview:
    index === 3
      ? 'A long question that should truncate rather than expand its row'
      : `Question ${index + 1}`,
}));
const labels = {
  loadingLabel: 'Loading',
  moreLabel: 'More',
  noText: 'No text',
  retryLabel: 'Retry',
  rowLabel: (number: string, preview: string) => `${number}: ${preview}`,
};
function Example() {
  const [current, setCurrent] = useState(rows.at(-1));
  const progress = useSharedValue(1);
  const bottom = useSharedValue(0);
  const directory = useTurnDirectory(progress);
  return (
    <ContentStack size="fill" align="center" justify="center">
      <Typography.Body>{current?.preview}</Typography.Body>
      <TurnDirectory
        bottomAccessoryHeight={bottom}
        contentBottomInset={0}
        contentTopInset={0}
        controller={directory}
        keyboardOffset={0}
        title="Questions"
        turnCount={rows.length}
      >
        <TurnDirectory.Panel
          title="Questions"
          onClose={directory.close}
          closeLabel="Close"
          count={String(rows.length)}
        >
          <TurnDirectory.List
            listKey="questions"
            labels={labels}
            hasNextPage={false}
            isFetchNextPageError={false}
            isFetchingNextPage={false}
            numbersFromLatest={false}
            loadMore={() => {}}
            rows={rows}
            totalCount={rows.length}
            onSelect={(item, target) =>
              void directory.select(target, async () => {
                setCurrent(item);
                return true;
              })
            }
          />
        </TurnDirectory.Panel>
      </TurnDirectory>
    </ContentStack>
  );
}
export const Jump: Story = { render: () => <Example /> };
