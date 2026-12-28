import type { LocaleFormat } from '@/frontend/i18n';

// Temporary bridge for remote render_ui calls. Keep the original tool details and
// project only readable values until both clients share a card format.
export function desktopCardText(name: string, input: unknown, format: LocaleFormat) {
  const ui =
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- load the protocol only when reading remote tool details
    require('@cherrystudio/gen-ui-protocol') as typeof import('@cherrystudio/gen-ui-protocol');
  if (!ui.isGenUiToolName(name)) return;
  try {
    const parsed = ui.genUiInputSchema.safeParse(input);
    const data = parsed.success ? parsed.data : ui.repairGenUiInput(input);
    if (!data || ui.findGenUiIssues(data).length) return;
    const view = ui.buildGenUiView(data);
    if (!view) return;
    const { elements } = view;
    const lines: (string | undefined)[] = [];
    function visit(id: string) {
      const element = elements[id];
      if (ui.isGenUiField(element)) {
        const { label, name, defaultValue } = element.props;
        lines.push([label ?? name, ui.formatGenUiFieldValue(defaultValue) ?? '—'].join(' · '));
      } else {
        switch (element.type) {
          case 'Card':
            lines.push(element.props.title, element.props.description);
            break;
          case 'Tab':
          case 'Badge':
            lines.push(element.props.label);
            break;
          case 'Alert':
            lines.push(element.props.title, element.props.text);
            break;
          case 'Text':
            lines.push(element.props.text);
            break;
          case 'Metric': {
            const { label, value, delta } = element.props;
            lines.push([label, value, delta].filter(Boolean).join(' · '));
            break;
          }
          case 'Progress': {
            const { label, value } = element.props;
            const percent = format.percent(value / 100, { maximumSignificantDigits: 15 });
            lines.push([label, percent].filter(Boolean).join(' · '));
            break;
          }
          case 'List':
            element.props.items.forEach((item, i) =>
              lines.push((element.props.ordered ? String(i + 1) + '. ' : '• ') + item),
            );
            break;
        }
      }
      element.children.forEach(visit);
    }
    visit(view.root);
    return lines.filter(Boolean).join('\n') || undefined;
  } catch {
    return undefined;
  }
}
