import { Analytics } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Analytics' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const points = [
  { key: 'one', label: 'Mon', value: 12 },
  { key: 'two', label: 'Tue', value: 24 },
  { key: 'three', label: 'Wed', value: null },
];

function Selectable() {
  const [index, setIndex] = useState<number>();
  const selected = index === undefined ? undefined : points[index];
  const value = String(selected?.value ?? '—');
  return (
    <Analytics.Trend
      title="36"
      showTotal
      picker={null}
      legend={[{ label: 'Requests', series: 1 }]}
      selection={
        selected
          ? {
              label: selected.label,
              value,
              clearLabel: 'Clear',
              onClear: () => setIndex(undefined),
            }
          : undefined
      }
    >
      <Analytics.Plot
        accessibilityLabel="Requests by day"
        accessibilityValueText={selected ? selected.label + ' ' + value : 'Total'}
        points={points}
        selectedIndex={index}
        onSelectIndex={setIndex}
        formatTick={String}
      />
    </Analytics.Trend>
  );
}

export const Trend: Story = { render: () => <Selectable /> };
export const Ranked: Story = {
  render: () => (
    <Analytics.Ranking
      emptyLabel="No records"
      items={[45, 25, 20, 10].map((value, index) => ({
        id: String(index),
        label: 'Group ' + (index + 1),
        value: String(value),
        ratio: value / 100,
        percentage: value + '%',
        columnAccessibilityLabel: 'Group ' + (index + 1) + ', ' + value + '%',
        accessibilityLabel: 'Group ' + (index + 1) + ', ' + value,
        onPress: fn(),
      }))}
    />
  ),
};
export const Composition: Story = {
  render: () => (
    <Analytics.Composition
      header={
        <Analytics.Heading
          title="Breakdown"
          info={{ accessibilityLabel: 'More information', text: 'Amounts are grouped by source.' }}
        />
      }
      groups={[
        { label: 'Input', value: '18', series: 1, rows: [{ label: 'Cached', value: '4' }] },
        { label: 'Output', value: '12', series: 2, rows: [] },
      ]}
      shares={[
        { series: 1, value: 18 },
        { series: 2, value: 12 },
      ]}
    />
  ),
};
export const Details: Story = {
  render: () => (
    <ContentStack gap="group">
      <Analytics.Figure>30</Analytics.Figure>
      <Analytics.PairTrack first={18} second={12} />
      <Analytics.Columns>
        <Analytics.Column label="Input" value="18" />
        <Analytics.Column label="Output" value="12" secondary />
      </Analytics.Columns>
      <Analytics.Amount unit="EUR" description="Estimated" value="€0.04" />
    </ContentStack>
  ),
};

export const FilteredReport: Story = {
  render: () => (
    <Analytics.Page topInset={0}>
      <Analytics.Controls>
        <Analytics.Period
          label="Last week"
          accessibilityLabel="Last week, December 7 to December 13"
          range="Dec 7 – Dec 13"
          onPress={fn()}
        />
        <Analytics.Filter
          accessibilityLabel="All projects"
          value="All projects"
          expanded={false}
          selected={false}
          onPress={fn()}
        />
      </Analytics.Controls>
      <Analytics.Records
        identity="week"
        data={['Design', 'Research']}
        keyExtractor={(name) => name}
        renderItem={({ item }) => (
          <Analytics.RecordRow
            accessibilityLabel={item}
            title={item}
            subtitle="Weekly report"
            date="Dec 11"
            value="128"
            unit="items"
            summary="3 contributors"
            onPress={fn()}
          />
        )}
      />
    </Analytics.Page>
  ),
};
