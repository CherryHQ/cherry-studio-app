import { CardContent, Drawing } from '@cherrystudio/ui/components';
import { useStateField } from '@openuidev/react-lang';
import { use } from 'react';

import { useI18n } from '@/frontend/i18n';
import { cardComponents } from '@/shared/data/types/generativeUI';

import { CardActions } from './cardActions';
import type { CardRenderer, CardRenderers } from './renderers';

const diagramData = cardComponents.Diagram.props.omit({ value: true });

function description(text: unknown) {
  return typeof text === 'string' && text ? (
    <CardContent.Description>{text}</CardContent.Description>
  ) : null;
}

const diagram: CardRenderer<'Diagram'> = function Diagram({ props }) {
  const { t } = useI18n();
  const step = useStateField(props.label, props.value);
  const parsed = diagramData.safeParse(props);
  if (!parsed.success) return description(props.label);
  const { label, keys, details, links } = parsed.data;
  if (!step.value || !keys.includes(step.value)) return description(label);
  return (
    <CardContent.Diagram
      label={label}
      keys={keys}
      details={details}
      links={links}
      value={step.value}
      onValueChange={step.setValue}
      incomingLabel={t('chat.interactive.incoming')}
      outgoingLabel={t('chat.interactive.outgoing')}
    />
  );
};

export const illustrations = {
  Diagram: diagram,
  Drawing: ({ props }) => {
    const drawing = cardComponents.Drawing.props.safeParse(props);
    if (!drawing.success) return description(props.description);
    return <Drawing description={drawing.data.description} shapes={drawing.data.shapes} />;
  },
  Photo: function Photo({ props }) {
    const { media } = use(CardActions);
    const photo = cardComponents.Photo.props.safeParse(props);
    if (!photo.success || !media?.photo) return description(props.caption);
    const { index, caption, marks } = photo.data;
    return media.photo(index, caption, marks ?? []);
  },
  Source: function Source({ props }) {
    const { media } = use(CardActions);
    const data = cardComponents.Source.props.safeParse(props);
    return data.success && media?.source
      ? media.source(data.data.id, data.data.note)
      : description(props.note);
  },
} satisfies Partial<CardRenderers>;
