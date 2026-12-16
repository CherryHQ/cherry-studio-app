import { Accordion, type AccordionVariant } from '@cherrystudio/ui/components';
import type { Meta, StoryObj } from '@storybook/react-native';
import { ScrollView, Text, View } from 'react-native';
import { ScopedTheme } from 'uniwind';

function AccordionSample({
  theme,
  variant,
}: {
  theme: 'light' | 'dark';
  variant: AccordionVariant;
}) {
  return (
    <ScopedTheme theme={theme}>
      <View className="gap-3 rounded-2xl border border-border-subtle bg-background p-4 border-continuous">
        <Text className="font-semibold text-base text-foreground capitalize">
          {theme} · {variant}
        </Text>
        <Accordion defaultValue="first" type="single" variant={variant}>
          <Accordion.Item value="first">
            <Accordion.Trigger subtitle="Optical chrome header + quiet body">
              Reading Discipline
            </Accordion.Trigger>
            <Accordion.Content>
              <Text className="text-sm text-muted-foreground">
                Collapsed pills carry subtle optical elevation; expanded content drops cleanly to
                calm prose.
              </Text>
            </Accordion.Content>
          </Accordion.Item>
          <Accordion.Item value="second">
            <Accordion.Trigger subtitle="Measured height + unmounts when closed">
              Natural Disclosure
            </Accordion.Trigger>
            <Accordion.Content>
              <Text className="text-sm text-muted-foreground">
                Reuses DisclosureContent height measurement and chevron rotation on the UI thread.
              </Text>
            </Accordion.Content>
          </Accordion.Item>
        </Accordion>
      </View>
    </ScopedTheme>
  );
}

const meta = {
  title: 'Components/Primitives/Accordion',
  decorators: [
    (Story) => (
      <ScrollView
        className="flex-1"
        contentContainerClassName="flex-grow gap-4 p-4"
        contentInsetAdjustmentBehavior="automatic"
      >
        <Story />
      </ScrollView>
    ),
  ],
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Variants: Story = {
  render: () => (
    <View className="gap-4">
      <AccordionSample theme="light" variant="pills" />
      <AccordionSample theme="light" variant="tiles" />
      <AccordionSample theme="dark" variant="pills" />
      <AccordionSample theme="dark" variant="tiles" />
    </View>
  ),
};
