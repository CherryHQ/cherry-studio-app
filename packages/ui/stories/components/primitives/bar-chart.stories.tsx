import { BarChart, type BarChartPoint, type BarChartProps } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { fn } from 'storybook/test';

const points: BarChartPoint[] = [
  { key: 'mon', label: 'Mon', value: 12 },
  { key: 'tue', label: 'Tue', value: 18 },
  { key: 'wed', label: 'Wed', value: null },
  { key: 'thu', label: 'Thu', value: 8 },
  { key: 'fri', label: 'Fri', value: 14 },
];

function Preview(args: BarChartProps) {
  const [index, setIndex] = useState<number>();
  const selected = args.isEmpty ? undefined : args.points[index ?? args.points.length - 1];
  const label = selected ? `${selected.label} · ${selected.value ?? '—'}` : 'No data';
  return (
    <View className="gap-4 p-4">
      <Text className="text-foreground">{label}</Text>
      <BarChart
        {...args}
        accessibilityValueText={label}
        selectedIndex={index}
        onSelectIndex={(next) => {
          setIndex(next);
          args.onSelectIndex(next);
        }}
      />
    </View>
  );
}

const meta = {
  title: 'Components/Primitives/BarChart',
  component: BarChart,
  args: {
    points,
    accessibilityLabel: 'Daily volume',
    accessibilityValueText: '',
    onSelectIndex: fn(),
    formatTick: String,
    height: 184,
  },
  render: (args) => <Preview {...args} />,
} satisfies Meta<typeof BarChart>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Daily: Story = {};
export const Stacked: Story = {
  args: {
    points: points.map(
      (point): BarChartPoint => ({
        ...point,
        value: point.value === null ? null : point.value / 100,
        segments: point.value
          ? [
              { color: 2, value: 0.05 },
              { color: 1, value: (point.value - 5) / 100 },
            ]
          : undefined,
      }),
    ),
  },
};
export const Empty: Story = { args: { isEmpty: true, accessibilityLabel: 'No data' } };
