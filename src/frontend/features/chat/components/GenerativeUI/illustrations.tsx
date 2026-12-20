import { Accordion, Button, Drawing, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline, useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { defineComponent, useStateField } from '@openuidev/react-lang';
import { use } from 'react';
import { useTranslation } from 'react-i18next';

import { cardComponents } from '@/shared/data/types/generativeUI';

import { CardActions } from './cardActions';

const diagramData = cardComponents.Diagram.props.omit({ value: true });

function description(text: unknown) {
  return typeof text === 'string' && text ? (
    <Typography.Description>{text}</Typography.Description>
  ) : null;
}

const diagram = defineComponent({
  name: 'Diagram',
  ...cardComponents.Diagram,
  component: function Diagram({ props }) {
    const { t } = useTranslation();
    const preserve = useMessageListDisclosureToggle();
    const step = useStateField(props.label, props.value);
    const parsed = diagramData.safeParse(props);
    if (!parsed.success) return description(props.label);
    const { label, keys, details, links = [] } = parsed.data;
    if (!step.value || !keys.includes(step.value)) return description(label);
    const select = (key: string | null) => {
      if (key && key !== step.value) {
        preserve();
        step.setValue(key);
      }
    };
    // Resolve a single hop, even for a cycle. An unknown endpoint cannot
    // create a target. The original steps remain readable independently.
    function neighbors(key: string, direction: 'outgoing' | 'incoming') {
      const outgoing = direction === 'outgoing';
      const destinations = keys.filter(
        (other) =>
          other !== key &&
          links.some(([a, b]) => (outgoing ? a === key && b === other : b === key && a === other)),
      );
      if (!destinations.length) return null;
      const title = outgoing ? t('chat.interactive.outgoing') : t('chat.interactive.incoming');
      return (
        <Inline wrap gap="compact">
          <Typography.Caption>{title}</Typography.Caption>
          {destinations.map((item) => (
            <Button
              key={item}
              size="sm"
              variant="secondary"
              accessibilityLabel={[title, item].join(', ')}
              onPress={() => select(item)}
            >
              {item}
            </Button>
          ))}
        </Inline>
      );
    }
    return (
      <ContentStack gap="tight">
        <Typography.Body accessibilityRole="header" emphasis="strong">
          {label}
        </Typography.Body>
        <Accordion
          type="single"
          variant="inline"
          value={step.value}
          collapsible={false}
          onValueChange={select}
        >
          {keys.map((key, i) => (
            <Accordion.Item
              key={key}
              value={key}
              step={{
                number: i + 1,
                connected:
                  i + 1 < keys.length &&
                  (!links.length || links.some(([a, b]) => a === key && b === keys[i + 1])),
              }}
            >
              <Accordion.Trigger>
                <Typography.Body emphasis={key === step.value ? 'strong' : 'medium'}>
                  {key}
                </Typography.Body>
              </Accordion.Trigger>
              <Accordion.Content>
                <ContentStack gap="compact">
                  <Typography.Body>{details[i]}</Typography.Body>
                  {neighbors(key, 'incoming')}
                  {neighbors(key, 'outgoing')}
                </ContentStack>
              </Accordion.Content>
            </Accordion.Item>
          ))}
        </Accordion>
      </ContentStack>
    );
  },
});

export const illustrations = {
  Diagram: diagram,
  Drawing: defineComponent({
    name: 'Drawing',
    ...cardComponents.Drawing,
    component: ({ props }) => {
      const drawing = cardComponents.Drawing.props.safeParse(props);
      return drawing.success ? <Drawing {...drawing.data} /> : description(props.description);
    },
  }),
  Photo: defineComponent({
    name: 'Photo',
    ...cardComponents.Photo,
    component: function Photo({ props }) {
      const { media } = use(CardActions);
      const photo = cardComponents.Photo.props.safeParse(props);
      if (!photo.success || !media?.photo) return description(props.caption);
      const { index, caption, marks } = photo.data;
      return media.photo(index, caption, marks ?? []);
    },
  }),
  Source: defineComponent({
    name: 'Source',
    ...cardComponents.Source,
    component: function Source({ props }) {
      const { media } = use(CardActions);
      const data = cardComponents.Source.props.safeParse(props);
      return data.success && media?.source
        ? media.source(data.data.id, data.data.note)
        : description(props.note);
    },
  }),
};
