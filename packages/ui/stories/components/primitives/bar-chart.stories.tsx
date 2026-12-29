import { BarChart, type BarChartPoint, type BarChartProps } from '@cherrystudio/ui/charts';
import type { Meta, StoryObj } from '@storybook/react-native';
import { View } from 'react-native';

const points: BarChartPoint[] = [
  { key: 'mon', label: 'Mon', value: 96 },
  { key: 'tue', label: 'Tue', value: 128 },
  { key: 'wed', label: 'Wed', value: 104 },
  { key: 'thu', label: 'Thu', value: 151 },
  { key: 'fri', label: 'Fri', value: 136 },
  { key: 'sat', label: 'Sat', value: 184 },
  { key: 'sun', label: 'Sun', value: 160 },
];

const meta = {
  title: 'Components/Primitives/BarChart',
  component: BarChart,
  args: {
    points,
    accessibilityLabel: 'Daily volume',
    formatTick: String,
    height: 160,
  },
  decorators: [
    (Story) => (
      <View className="p-4">
        <Story />
      </View>
    ),
  ],
} satisfies Meta<Extract<BarChartProps, { mode?: 'single' }>>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Daily: Story = {};
export const Signed: Story = {
  args: {
    points: [
      { key: 'may', label: 'May', value: 40 },
      { key: 'jun', label: 'Jun', value: 0 },
      { key: 'jul', label: 'Jul', value: -10 },
      { key: 'aug', label: 'Aug', value: 65 },
    ],
  },
};
export const StackedSegments: Story = {
  args: {
    showValues: false,
    points: points.map((point): BarChartPoint => ({
      ...point,
      value: point.value === null ? null : point.value / 10,
      segments: point.value
        ? [
            { color: 2, value: 4 },
            { color: 1, value: point.value / 10 - 4 },
          ]
        : undefined,
    })),
  },
};
export const Empty: Story = { args: { isEmpty: true, accessibilityLabel: 'No data' } };
