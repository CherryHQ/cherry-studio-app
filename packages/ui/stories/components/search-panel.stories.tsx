import { SearchPanel, Typography } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { fn } from 'storybook/test';

const meta = { title: 'Components/SearchPanel' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const choices = ['Watercolor', 'Water lilies', 'Charcoal'];
function Example({ refreshing = false }: { refreshing?: boolean }) {
  const [query, setQuery] = useState('Water');
  const [selected, setSelected] = useState('Watercolor');
  const settled = refreshing ? 'Water' : query;
  return (
    <SearchPanel
      placeholder="Search"
      closeLabel="Close"
      clearLabel="Clear"
      onClear={() => setQuery('')}
      onClose={fn()}
      value={query}
      onChangeText={setQuery}
    >
      <SearchPanel.Results
        identity={settled}
        refreshing={refreshing}
        loadingMore={false}
        loadingLabel="Loading"
        empty={{ description: 'No matches' }}
        data={choices.filter((v) => v.toLowerCase().includes(settled.toLowerCase()))}
        extraData={selected}
        keyExtractor={(v) => v}
        renderItem={({ item }) => (
          <SearchPanel.Result
            accessibilityLabel={item}
            disabled={refreshing}
            selected={item === selected}
            onPress={() => setSelected(item)}
          >
            <Typography.Body>{item}</Typography.Body>
          </SearchPanel.Result>
        )}
      />
    </SearchPanel>
  );
}

export const Ready: Story = { render: () => <Example /> };
export const Refreshing: Story = { render: () => <Example refreshing /> };
