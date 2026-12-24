import {
  AreaChart,
  BarChart,
  ChartFrame,
  DonutChart,
  LineChart,
  RankingBarChart,
  SparklineChart,
} from '@cherrystudio/ui/charts';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

function Card({ children }: { children: ReactNode }) {
  return <View className="rounded-2xl bg-card p-4">{children}</View>;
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
      <Card>
        <ChartFrame title="Weekly visitors" value="959" subtitle="Peak · Sat 184">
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
          />
        </ChartFrame>
      </Card>

      <Card>
        <ChartFrame title="Net change" subtitle="Signed zero baseline">
          <BarChart
            accessibilityLabel="Net change"
            points={[
              { key: 'apr', label: 'Apr', value: 40 },
              { key: 'may', label: 'May', value: null },
              { key: 'jun', label: 'Jun', value: 0 },
              { key: 'jul', label: 'Jul', value: -10 },
              { key: 'aug', label: 'Aug', value: 60 },
            ]}
          />
        </ChartFrame>
      </Card>

      <Card>
        <ChartFrame title="Café traffic" subtitle="Peak · Weekend 73">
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
          />
        </ChartFrame>
      </Card>

      <Card>
        <ChartFrame title="Daily orders" value="68 orders" subtitle="+19 vs Jun 5">
          <AreaChart
            accessibilityLabel="Daily orders"
            points={[
              { key: '1', label: 'Jun 1', value: 24 },
              { key: '2', label: 'Jun 2', value: 39 },
              { key: '3', label: 'Jun 3', value: 32 },
              { key: '4', label: 'Jun 4', value: 54 },
              { key: '5', label: 'Jun 5', value: 49 },
              { key: '6', label: 'Jun 6', value: 68 },
            ]}
          />
        </ChartFrame>
      </Card>

      <Card>
        <ChartFrame title="Kyoto trip budget">
          <DonutChart
            accessibilityLabel="Kyoto trip budget"
            totalLabel="Total"
            items={[
              { key: 'lodging', label: 'Lodging', value: 2400 },
              { key: 'transit', label: 'Transit', value: 1600 },
              { key: 'meals', label: 'Meals', value: 1500 },
            ]}
            formatValue={(v) => (v === null ? '—' : `¥${v.toLocaleString('en-US')}`)}
          />
        </ChartFrame>
      </Card>

      <Card>
        <ChartFrame title="Expense ranking" subtitle="Scaled to largest">
          <RankingBarChart
            accessibilityLabel="Expense ranking"
            items={[
              { key: 'lodging', label: 'Lodging', value: 2400 },
              { key: 'transit', label: 'Transit', value: 1600 },
              { key: 'meals', label: 'Meals', value: 1500 },
            ]}
            formatValue={(v) => (v === null ? '—' : `¥${v.toLocaleString('en-US')}`)}
          />
        </ChartFrame>
      </Card>

      <Card>
        <ChartFrame title="Inline trends">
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
        </ChartFrame>
      </Card>
    </ScrollView>
  );
}

function EmptyAndEdgeStatesGallery() {
  return (
    <ScrollView contentContainerStyle={galleryContentStyle}>
      <Card>
        <ChartFrame title="AreaChart · Missing gap (Jun 3 = null)">
          <AreaChart
            accessibilityLabel="Daily orders with missing day"
            points={[
              { key: '1', label: 'Jun 1', value: 24 },
              { key: '2', label: 'Jun 2', value: 39 },
              { key: '3', label: 'Jun 3', value: null },
              { key: '4', label: 'Jun 4', value: 54 },
              { key: '5', label: 'Jun 5', value: 47 },
              { key: '6', label: 'Jun 6', value: 68 },
            ]}
          />
        </ChartFrame>
      </Card>
      <Card>
        <BarChart accessibilityLabel="No bar data" isEmpty points={[]} />
      </Card>
      <Card>
        <LineChart accessibilityLabel="No line data" series={['Series A']} points={[]} />
      </Card>
      <Card>
        <AreaChart accessibilityLabel="No area data" points={[]} />
      </Card>
      <Card>
        <DonutChart accessibilityLabel="No breakdown data" items={[]} />
      </Card>
      <Card>
        <ChartFrame title="DonutChart · Zero total fallback">
          <DonutChart
            accessibilityLabel="Zero breakdown"
            items={[
              { key: 'a', label: 'Lodging', value: 0 },
              { key: 'b', label: 'Meals', value: 0 },
            ]}
          />
        </ChartFrame>
      </Card>
      <Card>
        <RankingBarChart accessibilityLabel="No ranking data" items={[]} />
      </Card>
      <Card>
        <SparklineChart accessibilityLabel="No sparkline data" label="Latency" values={[]} />
      </Card>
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
export const EmptyAndEdgeStates: Story = { render: () => <EmptyAndEdgeStatesGallery /> };
