import { BarChart, Input, Slider, type MarkdownBlockRenderer } from '@cherrystudio/ui/components';
import {
  createLibrary,
  defineComponent,
  reactive,
  Renderer,
  useStateField,
} from '@openuidev/react-lang';
import { type ReactElement, useState } from 'react';
import { Text, View } from 'react-native';
import { z } from 'zod';

const parameterBounds = z.object({
  min: z.number().int().nonnegative(),
  max: z.number().int().positive().max(1_000_000),
});

const Parameter = defineComponent({
  name: 'Parameter',
  description: 'Editable integer. Bind value to a $variable. Use 0 <= min < max <= 1000000.',
  props: z.object({
    label: z.string(),
    value: reactive(z.number()),
    ...parameterBounds.shape,
  }),
  component: function Parameter({ props: { label, value, min, max } }) {
    const field = useStateField(label, value);
    const [draft, setDraft] = useState<string>();
    const inRange = (amount: number) => Number.isInteger(amount) && amount >= min && amount <= max;
    const isValidInput = (text: string) => /^\d+$/.test(text) && inRange(Number(text));
    if (
      !field.isReactive ||
      !parameterBounds.safeParse({ min, max }).success ||
      min >= max ||
      !inRange(field.value)
    ) {
      return <Text className="text-destructive">Invalid parameter: {label}</Text>;
    }

    return (
      <View className="gap-2">
        <View className="flex-row items-center justify-between gap-3">
          <Text className="flex-1 font-medium text-foreground">{label}</Text>
          <View className="w-28">
            <Input
              accessibilityLabel={label}
              keyboardType="number-pad"
              invalid={draft !== undefined && !isValidInput(draft)}
              value={draft ?? String(field.value)}
              onChangeText={(text) => {
                setDraft(text);
                if (isValidInput(text)) field.setValue(Number(text));
              }}
              onEndEditing={() => setDraft(undefined)}
            />
          </View>
        </View>
        <Slider
          accessibilityLabel={label}
          min={min}
          max={max}
          minimumValueLabel={String(min)}
          maximumValueLabel={String(max)}
          value={field.value}
          onValueChange={(next) => {
            if (!inRange(next)) return;
            setDraft(undefined);
            field.setValue(next);
          }}
        />
      </View>
    );
  },
});

const Metric = defineComponent({
  name: 'Metric',
  description:
    'A calculated result. Put units in the label. Use a short string for exceptional cases.',
  props: z.object({ label: z.string(), value: z.union([z.number(), z.string()]) }),
  component: ({ props: { label, value } }) => (
    <View className="flex-row flex-wrap items-baseline justify-between gap-2">
      <Text className="text-muted-foreground">{label}</Text>
      <Text className="font-semibold text-2xl text-foreground">{value}</Text>
    </View>
  ),
});

const barProps = z.object({
  title: z.string(),
  labels: z.array(z.string()).min(2).max(8),
  values: z.array(z.number().nonnegative()).min(2).max(8),
});

const Bars = defineComponent({
  name: 'Bars',
  description:
    'Compare 2 to 8 nonnegative amounts. Use matching arrays of short labels and numbers.',
  props: barProps,
  component: function Bars({ props }) {
    const [index, setIndex] = useState<number>();
    const { title, labels, values } = props;
    // The renderer evaluates array references once before installing their defaults.
    if (labels === undefined || values === undefined) return null;
    if (!barProps.safeParse(props).success || labels.length !== values.length) {
      return <Text className="text-destructive">Invalid series: {title}</Text>;
    }
    if (index !== undefined && index >= labels.length) {
      setIndex(undefined);
      return null;
    }
    const points = labels.map((label, i) => ({ key: String(i), label, value: values[i] }));
    const selected = points[index ?? points.length - 1];
    const summary = `${selected.label} · ${selected.value}`;
    return (
      <View className="gap-2">
        <Text className="font-medium text-foreground">{title}</Text>
        <Text className="text-muted-foreground">{summary}</Text>
        <BarChart
          points={points}
          height={128}
          accessibilityLabel={title}
          accessibilityValueText={summary}
          selectedIndex={index}
          onSelectIndex={setIndex}
          formatTick={String}
        />
      </View>
    );
  },
});

const Card = defineComponent({
  name: 'Card',
  description: 'The single calculator card. Place inputs before their results.',
  props: z.object({
    title: z.string(),
    children: z
      .array(z.union([Parameter.ref, Metric.ref, Bars.ref]))
      .min(1)
      .max(8),
  }),
  component: ({ props, renderNode }) => (
    <View className="gap-4 rounded-3xl bg-card p-5">
      <Text className="font-semibold text-foreground text-xl">{props.title}</Text>
      {renderNode(props.children)}
    </View>
  ),
});

export const library = createLibrary({ root: 'Card', components: [Card, Parameter, Metric, Bars] });

function OpenUIBlock({ source, fallback }: { source: string; fallback: ReactElement }) {
  const [failed, setFailed] = useState(false);
  if (failed || !source.trim() || source.length > 8192 || source.includes(']]>openui:'))
    return fallback;
  return (
    <Renderer
      response={source}
      library={library}
      publishObservability={false}
      onError={(errors) => {
        if (errors.some((error) => error.severity !== 'warning')) setFailed(true);
      }}
      onParseResult={(result) => {
        if (
          !result?.root ||
          result.meta.incomplete ||
          result.meta.unresolved.length ||
          result.queryStatements.length
        ) {
          setFailed(true);
        }
      }}
    />
  );
}

// An edited program starts fresh. Appending prose after a complete block preserves its inputs.
export const renderOpenUI: MarkdownBlockRenderer = (block) => (
  <OpenUIBlock key={block.source} {...block} />
);
