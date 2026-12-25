import type { GenUiElement } from '@cherrystudio/gen-ui-protocol';
import { Analytics, InteractionCard, Typography, ValueRow } from '@cherrystudio/ui/components';
import { AdaptiveGrid, ContentStack } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import type { LocaleFormat } from '@/frontend/i18n';

// Only the remote tool detail owns this compatibility reader. Its removal leaves the
// original tool input/output intact. Nothing here enters the local OpenUI runtime.
export function DesktopCardPreview({
  name,
  input,
  format,
}: {
  name: string;
  input: unknown;
  format: LocaleFormat;
}) {
  try {
    const { buildGenUiView, findGenUiIssues, genUiInputSchema, isGenUiToolName, repairGenUiInput } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- only load the desktop protocol when viewing remote tool details
      require('@cherrystudio/gen-ui-protocol') as typeof import('@cherrystudio/gen-ui-protocol');
    if (!isGenUiToolName(name)) return null;
    const parsed = genUiInputSchema.safeParse(input);
    const data = parsed.success ? parsed.data : repairGenUiInput(input);
    if (!data || findGenUiIssues(data).length) return null;
    const view = buildGenUiView(data);
    if (!view) return null;
    const { elements } = view;
    function render(id: string): ReactNode {
      const element = elements[id];
      if (!element) return null;
      const children = element.children.map(render);
      switch (element.type) {
        case 'Grid':
          return <AdaptiveGrid key={id}>{children}</AdaptiveGrid>;
        case 'Card':
          return (
            <InteractionCard.Inline key={id} title={element.props.title}>
              {element.props.description && (
                <Typography.Description>{element.props.description}</Typography.Description>
              )}
              {children}
            </InteractionCard.Inline>
          );
        case 'Tab':
          return (
            <ContentStack key={id} gap="compact">
              <Typography.Heading>{element.props.label}</Typography.Heading>
              {children}
            </ContentStack>
          );
        case 'Tabs':
        case 'Stack':
          return (
            <ContentStack key={id} gap="item">
              {children}
            </ContentStack>
          );
        default:
          return <Leaf key={id} element={element} format={format} />;
      }
    }
    return render(view.root);
  } catch {
    return null;
  }
}

// Keep data readable without fetching media, mounting editable fields or executing buttons.
function Leaf({ element, format }: { element: GenUiElement; format: LocaleFormat }) {
  switch (element.type) {
    case 'Text':
      return element.props.variant === 'heading' || element.props.variant === 'title' ? (
        <Typography.Heading>{element.props.text}</Typography.Heading>
      ) : (
        <Typography.Body>{element.props.text}</Typography.Body>
      );
    case 'Alert':
      return (
        <Typography.Body>
          {[element.props.title, element.props.text].filter(Boolean).join('\n')}
        </Typography.Body>
      );
    case 'Image':
      return <Typography.Description>{element.props.alt}</Typography.Description>;
    case 'Badge':
      return <Typography.Compact>{element.props.label}</Typography.Compact>;
    case 'List':
      return (
        <Typography.Body>
          {element.props.items
            .map((item, i) => (element.props.ordered ? String(i + 1) + '. ' : '• ') + item)
            .join('\n')}
        </Typography.Body>
      );
    case 'Metric':
      return (
        <ValueRow
          variant="detail"
          label={element.props.label}
          value={[element.props.value, element.props.delta]
            .filter((item) => item != null && String(item) !== '')
            .join(' · ')}
        />
      );
    case 'Progress':
      return (
        <Typography.Body>
          {[
            element.props.label,
            format.percent(element.props.value / 100, { maximumSignificantDigits: 15 }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </Typography.Body>
      );
    case 'Chart': {
      const { title, categories, series } = element.props;
      return (
        <Analytics.Table
          headers={[title ?? '', ...series.map((s) => s.name)]}
          rows={categories.map((label, i) => ({
            key: String(i),
            cells: [
              { text: label, numeric: false },
              ...series.map((s) => ({ text: String(s.values[i]), numeric: true })),
            ],
          }))}
        />
      );
    }
    case 'Table': {
      const { columns, rows } = element.props;
      return (
        <Analytics.Table
          headers={columns.map((c) => c.label)}
          rows={rows.map((row, i) => ({
            key: String(i),
            cells: columns.map(({ key }) => ({
              text: String(Object.hasOwn(row, key) ? (row[key] ?? '—') : '—'),
              numeric: typeof row[key] === 'number',
            })),
          }))}
        />
      );
    }
    case 'Input':
    case 'Select':
    case 'RadioGroup':
    case 'CheckboxGroup': {
      const { label, name, defaultValue } = element.props;
      return (
        <ValueRow
          variant="detail"
          label={label ?? name}
          value={Array.isArray(defaultValue) ? defaultValue.join(', ') : (defaultValue ?? '—')}
        />
      );
    }
    default:
      return null;
  }
}
