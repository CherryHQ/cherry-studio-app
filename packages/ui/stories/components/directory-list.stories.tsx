import { DirectoryList, Section } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';

const meta = { title: 'Components/DirectoryList' } satisfies Meta;
export default meta;

const data = ['Example', 'Organization'];
export const GroupedDirectory: StoryObj<typeof meta> = {
  render: () => (
    <DirectoryList.Pane>
      <DirectoryList
        data={data}
        keyExtractor={(item) => item}
        renderItem={({ item, index }) => (
          <DirectoryList.Chrome inset>
            <DirectoryList.Slice first={index === 0} last={index === data.length - 1}>
              <Section.Item label={item} />
            </DirectoryList.Slice>
          </DirectoryList.Chrome>
        )}
      />
    </DirectoryList.Pane>
  ),
};
