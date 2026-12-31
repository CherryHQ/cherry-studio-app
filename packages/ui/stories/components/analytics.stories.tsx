import { BarChart, RankingBarChart } from '@cherrystudio/ui/charts';
import { Analytics, CardContent } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { fn } from 'storybook/test';

const meta = { title: 'Components/Analytics' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const orders = [
  { key: 'apr', label: 'Apr', values: [10, 8] },
  { key: 'may', label: 'May', values: [16, 11] },
  { key: 'jun', label: 'Jun', values: [12, 15] },
];

export const CategoryComparison: Story = {
  render: () => (
    <ContentStack gap="section">
      <BarChart
        accessibilityLabel="Sales change"
        mode="grouped"
        series={['Store', 'Online']}
        points={orders.map((point) => ({ ...point, values: point.values.map((v) => v - 10) }))}
      />
      <BarChart
        accessibilityLabel="Orders"
        mode="stacked"
        series={['Store', 'Online']}
        points={orders}
      />
      <RankingBarChart
        accessibilityLabel="Net difference"
        signed
        items={[
          { key: 'store', label: 'Store', value: 6 },
          { key: 'outlet', label: 'Outlet', value: 0 },
          { key: 'web', label: 'Online', value: -2 },
        ]}
      />
    </ContentStack>
  ),
};

export const ComparisonTable: Story = {
  render: () => (
    <Analytics.Table
      headers={['Model', 'Price', 'Battery', 'Availability']}
      sort={{
        label: 'Sort',
        withFilterLabel: 'Sort and filter',
        ascending: 'Sort ascending',
        descending: 'Sort descending',
        reset: 'Restore original order',
      }}
      filter={{ column: 3, label: 'Filter', allLabel: 'Show all' }}
      rows={[
        { model: 'Air', price: 999, hours: 15, available: true },
        { model: 'Pro', price: 1499, hours: 18, available: false },
        { model: 'Mini', price: 799, hours: 10, available: true },
      ].map(({ model, price, hours, available }) => {
        const status = available ? 'In stock' : 'Sold out';
        return {
          key: model,
          cells: [
            { text: model },
            { text: '$' + price, sortValue: { amount: price, currency: 'USD' } },
            { text: hours + ' h', sortValue: { amount: hours, unit: 'h' } },
            {
              text: status,
              badge: { tone: available ? 'positive' : 'warning' },
            },
          ],
          action: available ? (
            <CardContent.Action variant="link" label={'Compare ' + model} onPress={fn()} />
          ) : undefined,
        };
      })}
    />
  ),
};

const points = [
  { key: 'one', label: 'Mon', value: 12 },
  { key: 'two', label: 'Tue', value: 24 },
  { key: 'three', label: 'Wed', value: null },
];

export const Trend: Story = {
  render: () => (
    <Analytics.Trend title="36" showTotal picker={null} legend={[{ label: 'Requests', series: 1 }]}>
      <Analytics.Plot accessibilityLabel="Requests by day" points={points} formatTick={String} />
    </Analytics.Trend>
  ),
};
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
