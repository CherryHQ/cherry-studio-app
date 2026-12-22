import { Button, ParameterSheet, RatioPicker, Section } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/Parameters' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const cards = [
  { label: 'Automatic', option: 'auto' },
  { label: '1:1', option: 'square', ratio: { width: 1, height: 1 }, pixels: '1024×1024' },
  { label: '3:2', option: 'landscape', ratio: { width: 3, height: 2 }, pixels: '1536×1024' },
  { label: '2:3', option: 'portrait', ratio: { width: 2, height: 3 }, pixels: '1024×1536' },
];

function Settings() {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState('portrait');
  const [quality, setQuality] = useState('High');
  const [count, setCount] = useState(1);
  return (
    <ContentStack gap="compact">
      <RatioPicker.Shortcuts
        choices={cards.flatMap(({ ratio, label, option }) =>
          ratio
            ? [
                {
                  label,
                  accessibilityLabel: label,
                  ratio,
                  selected: option === selected,
                  onPress: () => setSelected(option),
                },
              ]
            : [],
        )}
      />
      <Button onPress={() => setOpen(true)}>
        <Button.Label>Parameters</Button.Label>
      </Button>
      {open ? (
        <ParameterSheet
          title="Parameters"
          backLabel="Back"
          onDismiss={() => setOpen(false)}
          renderRoot={(push) => (
            <ParameterSheet.Form>
              <RatioPicker label="Size" cards={cards} selected={selected} onSelect={setSelected} />
              <ParameterSheet.Range
                label="Count"
                decreaseLabel="Decrease"
                increaseLabel="Increase"
                min={1}
                max={4}
                value={count}
                onValueChange={setCount}
              />
              <ParameterSheet.NavigationRow
                label="Quality"
                value={quality}
                onPress={() => push({ key: 'quality' })}
              />
            </ParameterSheet.Form>
          )}
          renderPage={(_page, { pop }) => ({
            title: 'Quality',
            editing: false,
            content: (
              <ParameterSheet.Form variant="options">
                <Section variant="plain">
                  {['High', 'Medium', 'Low'].map((label) => (
                    <Section.RadioItem
                      key={label}
                      label={label}
                      selected={quality === label}
                      onPress={() => {
                        setQuality(label);
                        pop();
                      }}
                    />
                  ))}
                </Section>
              </ParameterSheet.Form>
            ),
          })}
        />
      ) : null}
    </ContentStack>
  );
}
export const Editable: Story = { render: () => <Settings /> };
