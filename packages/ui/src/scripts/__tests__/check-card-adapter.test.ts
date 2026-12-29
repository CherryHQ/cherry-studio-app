import { parseSync } from 'oxc-parser';

import { checkCardAdapter } from '../check-card-adapter';

function violations(source: string) {
  const { program, errors } = parseSync('adapter.tsx', source);
  expect(errors).toEqual([]);
  const messages: string[] = [];
  checkCardAdapter(program, (_, message) => messages.push(message));
  return messages;
}

test.each([
  ['<CardContent.Text className="p-2" />', 'className'],
  ['const options = { cell: { ["style"]: styles.cell } };', 'style'],
  ['const props = { flow: { gap: "item" } };', 'gap'],
  ['const cell = { content: { paddingHorizontal: 8 } };', 'paddingHorizontal'],
  ['<CardContent.Row flow={overrides} />', 'Row props'],
  ['<CardContent.Text {...forwarded} />', 'spreading props'],
  ['<CardContent.Action variant={variant ?? "primary"} />', 'variant'],
  ['<ContentList marker="number" />', 'marker'],
  ['const badge = { tone: "error" };', 'tone'],
  ['import { Button as Action } from "@cherrystudio/ui/components";', 'compose card UI'],
  ['export { Button } from "@cherrystudio/ui/components";', 'import named'],
  [
    'import { Analytics as A } from "@cherrystudio/ui/components"; <A.Heading />',
    'Analytics.Heading',
  ],
])('rejects card presentation in %s', (source, reason) => {
  expect(violations(source)).toContainEqual(expect.stringContaining(reason));
});

test('card adapters pass through model data, translated labels and callbacks', () => {
  expect(
    violations(`
    import { CardContent, type MarkdownBlockRenderer } from "@cherrystudio/ui/components";
    const row = ({props, renderNode}) => <CardContent.Row flow={props}>{renderNode(props.children)}</CardContent.Row>;
    const action = <CardContent.Action variant={variant} icon={options?.icon} label={t("retry")} onPress={retry} />;
    const cell = { text, badge: { tone: data.tone } };
  `),
  ).toEqual([]);
});
