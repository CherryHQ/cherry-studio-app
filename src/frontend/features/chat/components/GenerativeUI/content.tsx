import { Analytics, CardContent, ContentList } from '@cherrystudio/ui/components';

import { formatMeasurement } from '@/frontend/components/Message/interactive';
import { useI18n } from '@/frontend/i18n';
import { cardComponents } from '@/shared/data/types/generativeUI';
import { listElements } from '@/shared/utils/interactive';

import type { CardRenderers } from './renderers';

export const content = {
  Icon: ({ props }) => {
    const result = cardComponents.Icon.props.safeParse(props);
    if (!result.success) return null;
    const { name, tone } = result.data;
    return <CardContent.Icon name={name} tone={tone} />;
  },
  Divider: () => <CardContent.Divider />,
  Alert: ({ props }) => {
    const result = cardComponents.Alert.props.safeParse(props);
    if (!result.success) return null;
    const { text, title, tone } = result.data;
    return <CardContent.Alert text={text} title={title} tone={tone} />;
  },
  Badge: ({ props }) => {
    const result = cardComponents.Badge.props.safeParse(props);
    if (!result.success) return null;
    const { text, tone } = result.data;
    return <CardContent.Status label={String(text)} tone={tone} />;
  },
  Metric: function Result({ props }) {
    const { format } = useI18n();
    const result = cardComponents.Metric.props.safeParse(props);
    if (!result.success) return null;
    const { label, value, change } = result.data;
    return (
      <Analytics.Metric
        label={label}
        value={typeof value === 'object' ? formatMeasurement(value, format) : value}
        change={
          change && {
            label: formatMeasurement(change.delta, format),
            trend: change.trend,
            tone: change.tone,
          }
        }
      />
    );
  },
  List: function List({ props, renderNode }) {
    const { t } = useI18n();
    const { marker, preview, children } = props;
    return (
      <ContentList
        marker={marker}
        preview={
          preview
            ? {
                count: preview,
                expandLabel: t('chat.interaction.expand'),
                collapseLabel: t('chat.interaction.collapse'),
              }
            : undefined
        }
      >
        {renderNode(listElements(children))}
      </ContentList>
    );
  },
  ListItem: function ListItem({ props, renderNode }) {
    const { format } = useI18n();
    const result = cardComponents.ListItem.props.safeParse(props);
    if (!result.success) return null;
    const { title, options, children } = result.data;
    const trailing = listElements(children);
    return (
      <CardContent.ListItem
        title={title}
        description={options?.description}
        icon={options?.icon}
        value={options?.value === undefined ? undefined : formatMeasurement(options.value, format)}
      >
        {trailing.length ? renderNode(trailing) : null}
      </CardContent.ListItem>
    );
  },
} satisfies Partial<CardRenderers>;
