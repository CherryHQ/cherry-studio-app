import InfoIcon from '@cherrystudio/app-icons/icons/info';
import { IdentityList, Typography } from '@cherrystudio/ui/components';
import { PageContainer } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/IdentityList' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const names = ['Research', 'Design', 'Planning'];

export const SplitActions: Story = {
  render: () => (
    <IdentityList
      data={names}
      bottomInset={0}
      keyExtractor={(name) => name}
      renderItem={({ item, index }) => (
        <PageContainer maxWidth="reading" gutter="none">
          <IdentityList.Slice first={index === 0} last={index === names.length - 1}>
            <IdentityList.Row
              accessibilityLabel={item}
              avatar={<Typography.Title>{item[0]}</Typography.Title>}
              title={item}
              description="Shared"
              layout="split"
              onPress={fn()}
              action={{ label: 'Details', icon: InfoIcon, onPress: fn() }}
            />
          </IdentityList.Slice>
        </PageContainer>
      )}
    />
  ),
};
