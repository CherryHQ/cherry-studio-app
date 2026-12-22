import {
  AreaChart,
  BarChart,
  LineChart,
  RankingBarChart,
  RingChart,
  SparklineChart,
} from '@cherrystudio/ui/charts';
import { Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

function ChartCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="rounded-2xl bg-card p-4">
      <ContentStack gap="compact">
        <Typography.Body emphasis="strong">{title}</Typography.Body>
        {children}
      </ContentStack>
    </View>
  );
}

const galleryContentStyle = {
  gap: 16,
  paddingHorizontal: 16,
  paddingTop: 56,
  paddingBottom: 48,
} as const;

function ChartsGallery() {
  return (
    <ScrollView contentContainerStyle={galleryContentStyle}>
      <ChartCard title="BarChart · Single">
        <BarChart
          accessibilityLabel="Weekly visitors"
          points={[
            { key: 'mon', label: 'Mon', value: 96 },
            { key: 'tue', label: 'Tue', value: 128 },
            { key: 'wed', label: 'Wed', value: 104 },
            { key: 'thu', label: 'Thu', value: 151 },
            { key: 'fri', label: 'Fri', value: 136 },
            { key: 'sat', label: 'Sat', value: 184 },
            { key: 'sun', label: 'Sun', value: 160 },
          ]}
          color={4}
          formatTick={String}
        />
      </ChartCard>

      <ChartCard title="BarChart · Grouped">
        <BarChart
          accessibilityLabel="Store comparison (grouped)"
          mode="grouped"
          series={['Store A', 'Store B']}
          points={[
            { key: 'may', label: 'May', value: null, values: [40, 60] },
            { key: 'jun', label: 'Jun', value: null, values: [0, null] },
            { key: 'jul', label: 'Jul', value: null, values: [30, -10] },
          ]}
          formatTick={String}
        />
      </ChartCard>

      <ChartCard title="BarChart · Stacked & Signed">
        <BarChart
          accessibilityLabel="Store totals (stacked)"
          mode="stacked"
          series={['Store A', 'Store B']}
          points={[
            { key: 'may', label: 'May', value: null, values: [40, 60] },
            { key: 'jun', label: 'Jun', value: null, values: [0, null] },
            { key: 'jul', label: 'Jul', value: null, values: [30, -10] },
          ]}
          formatTick={String}
        />
      </ChartCard>

      <ChartCard title="LineChart · Shared Scale">
        <LineChart
          accessibilityLabel="Café traffic"
          series={['Weekday', 'Weekend']}
          points={[
            { key: '08', label: '08:00', values: [42, 12] },
            { key: '10', label: '10:00', values: [18, 35] },
            { key: '12', label: '12:00', values: [51, 58] },
            { key: '14', label: '14:00', values: [33, 73] },
            { key: '16', label: '16:00', values: [26, 62] },
            { key: '18', label: '18:00', values: [39, 44] },
          ]}
          formatTick={String}
          formatValue={(v) => (v === null ? '—' : String(v))}
        />
      </ChartCard>

      <ChartCard title="AreaChart · Gradient & Gap">
        <AreaChart
          accessibilityLabel="Daily orders"
          points={[
            { key: '1', label: 'Jun 1', value: 24 },
            { key: '2', label: 'Jun 2', value: 39 },
            { key: '3', label: 'Jun 3', value: null },
            { key: '4', label: 'Jun 4', value: 54 },
            { key: '5', label: 'Jun 5', value: 47 },
            { key: '6', label: 'Jun 6', value: 68 },
          ]}
        />
      </ChartCard>

      <ChartCard title="RingChart · Breakdown">
        <RingChart
          accessibilityLabel="Kyoto trip budget"
          totalLabel="Total"
          items={[
            { key: 'lodging', label: 'Lodging', value: 2400 },
            { key: 'transit', label: 'Transit', value: 1600 },
            { key: 'meals', label: 'Meals', value: 1500 },
          ]}
          formatValue={(v) => (v === null ? '—' : `¥${v.toLocaleString('en-US')}`)}
        />
      </ChartCard>

      <ChartCard title="RankingBarChart · Read-only">
        <RankingBarChart
          accessibilityLabel="Expense ranking"
          items={[
            { key: 'lodging', label: 'Lodging', value: 2400 },
            { key: 'transit', label: 'Transit', value: 1600 },
            { key: 'meals', label: 'Meals', value: 1500 },
          ]}
          formatValue={(v) => (v === null ? '—' : `¥${v.toLocaleString('en-US')}`)}
        />
      </ChartCard>

      <ChartCard title="SparklineChart · Inline Trends">
        <ContentStack gap="compact">
          <SparklineChart
            accessibilityLabel="Active users trend"
            label="Active users"
            values={[12, 18, 15, 21, 24, 22, 29]}
          />
          <SparklineChart
            accessibilityLabel="Constant metric"
            label="Uptime"
            values={[99, 99, 99, 99]}
          />
        </ContentStack>
      </ChartCard>
    </ScrollView>
  );
}

function EmptyStatesGallery() {
  return (
    <ScrollView contentContainerStyle={galleryContentStyle}>
      <ChartCard title="BarChart · Empty">
        <BarChart accessibilityLabel="No bar data" isEmpty points={[]} formatTick={String} />
      </ChartCard>
      <ChartCard title="LineChart · Empty">
        <LineChart
          accessibilityLabel="No line data"
          series={['Series A']}
          points={[]}
          formatTick={String}
          formatValue={(v) => (v === null ? '—' : String(v))}
        />
      </ChartCard>
      <ChartCard title="AreaChart · Empty">
        <AreaChart accessibilityLabel="No area data" points={[]} />
      </ChartCard>
      <ChartCard title="RingChart · Empty">
        <RingChart accessibilityLabel="No breakdown data" items={[]} />
      </ChartCard>
      <ChartCard title="RankingBarChart · Empty">
        <RankingBarChart accessibilityLabel="No ranking data" items={[]} />
      </ChartCard>
      <ChartCard title="SparklineChart · Empty">
        <SparklineChart accessibilityLabel="No sparkline data" label="Latency" values={[]} />
      </ChartCard>
    </ScrollView>
  );
}

const meta = {
  title: 'Charts/Gallery',
  component: ChartsGallery,
} satisfies Meta<typeof ChartsGallery>;

export default meta;

type Story = StoryObj<typeof meta>;

export const AllPureDisplay: Story = {};
export const EmptyStates: Story = { render: () => <EmptyStatesGallery /> };
