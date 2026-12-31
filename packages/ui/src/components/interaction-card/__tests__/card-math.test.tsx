import { NoticeLine } from '@ui/components/content-state/notice-line';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { InteractionCard } from '..';
import { Action } from '../content/actions';
import { Choice } from '../content/controls';
import { Disclosure } from '../content/layout';
import { Caption, Description, Heading, Text as CardText } from '../content/values';
import { NumberedOptionRow } from '../fields';
import { InlineCard } from '../frame';
import { CardHeader } from '../header';

jest.mock('react-native-enriched-markdown', () => {
  const { createElement } = jest.requireActual('react');
  return {
    EnrichedMarkdownText: (props: object) => createElement('EnrichedMarkdownText', props),
  };
});

jest.mock('uniwind', () => ({
  useResolveClassNames: () => ({ color: '#111111', fontSize: 14, lineHeight: 20 }),
  useUniwind: () => ({ theme: 'light' }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 40, bottom: 20 }),
}));
jest.mock('@ui/layout/message-list-disclosure', () => ({
  useMessageListDisclosureToggle: () => jest.fn(),
}));
jest.mock('@ui/components/accordion', () => ({
  Accordion: Object.assign(({ children }: React.PropsWithChildren) => <>{children}</>, {
    Item: ({ children }: React.PropsWithChildren) => <>{children}</>,
    Trigger: ({ children }: React.PropsWithChildren) => {
      const { createElement } = jest.requireActual('react');
      return createElement('AccordionTrigger', null, children);
    },
    Content: ({ children }: React.PropsWithChildren) => {
      const { createElement } = jest.requireActual('react');
      return createElement('AccordionContent', null, children);
    },
  }),
}));
jest.mock('@ui/components/background-press', () => ({}));
jest.mock('@ui/components/button', () => ({
  Button: ({ children }: React.PropsWithChildren) => {
    const { createElement } = jest.requireActual('react');
    return createElement('Button', null, children);
  },
}));
jest.mock('@ui/components/skeleton', () => ({ Skeleton: 'Skeleton' }));
jest.mock('@ui/components/tactile-pressable', () => {
  const { createElement } = jest.requireActual('react');
  return {
    TactilePressable: ({ children, ...props }: React.PropsWithChildren<object>) =>
      createElement('TactilePressable', props, children),
  };
});
jest.mock('@ui/components/typography/first-line', () => ({
  FirstLine: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

let renderer: ReactTestRenderer;

afterEach(() => {
  if (renderer) act(() => renderer.unmount());
});

describe('interaction-card math rendering', () => {
  test('NumberedOptionRow keeps plain options fast and shields math options from touch interception', () => {
    const onPress = jest.fn();
    act(() => {
      renderer = create(
        <NumberedOptionRow
          description="Plain hint"
          disabled={false}
          index={0}
          label="Price $4"
          onPress={onPress}
          selected={false}
        />,
      );
    });
    expect(renderer.root.findAllByType('EnrichedMarkdownText' as never)).toHaveLength(0);

    act(() => {
      renderer.update(
        <NumberedOptionRow
          description={String.raw`提示：$\sqrt{2}$`}
          disabled={false}
          index={1}
          label={String.raw`- $\frac{1}{2}$`}
          onPress={onPress}
          selected
        />,
      );
    });

    const pressable = renderer.root.findByType('TactilePressable' as never);
    expect(pressable.props.accessibilityLabel).toBe(String.raw`- $\frac{1}{2}$`);
    expect(pressable.props.accessibilityHint).toBe(String.raw`提示：$\sqrt{2}$`);

    const mathNodes = renderer.root.findAllByType('EnrichedMarkdownText' as never);
    expect(mathNodes).toHaveLength(2);
    expect(mathNodes[0].props.markdown).toBe(String.raw`\- $\frac{1}{2}$`);
    expect(mathNodes[0].props.selectable).toBe(false);
    expect(mathNodes[1].props.markdown).toBe(String.raw`提示：$\sqrt{2}$`);
    expect(mathNodes[1].props.selectable).toBe(false);

    expect(renderer.root.findAllByProps({ pointerEvents: 'none' }).length).toBeGreaterThanOrEqual(
      2,
    );

    act(() => pressable.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('renders math in CardHeader, InlineCard, Note, and FieldLabel while leaving plain copy untouched', () => {
    act(() => {
      renderer = create(
        <>
          <CardHeader title="Plain title" />
          <InlineCard title="Plain heading">Body</InlineCard>
          <InteractionCard.Note>Plain note</InteractionCard.Note>
          <InteractionCard.FieldLabel>Plain field</InteractionCard.FieldLabel>
        </>,
      );
    });
    expect(renderer.root.findAllByType('EnrichedMarkdownText' as never)).toHaveLength(0);

    act(() => {
      renderer.update(
        <>
          <CardHeader title={String.raw`求 $\frac{1}{2}$`} />
          <InlineCard title={String.raw`函数 $f(x)$`}>Body</InlineCard>
          <InteractionCard.Note selectable>{String.raw`说明 $\alpha$`}</InteractionCard.Note>
          <InteractionCard.FieldLabel>{String.raw`变量 $x^2$`}</InteractionCard.FieldLabel>
        </>,
      );
    });
    const nodes = renderer.root.findAllByType('EnrichedMarkdownText' as never);
    expect(nodes.map((node) => node.props.markdown)).toEqual([
      String.raw`求 $\frac{1}{2}$`,
      '函数 $f(x)$',
      String.raw`说明 $\alpha$`,
      '变量 $x^2$',
    ]);
    expect(nodes.every((node) => node.props.md4cFlags.latexMath === true)).toBe(true);
    expect(nodes[2].props.selectable).toBe(true);
  });

  test('renders math in Choice (radio and select), value blocks, NoticeLine, Disclosure, and Action detail', () => {
    act(() => {
      renderer = create(
        <>
          <Choice
            emptyLabel="Empty"
            kind="radio"
            label={String.raw`选择 $\cos(\alpha+\beta)$`}
            locale="zh-CN"
            onValueChange={jest.fn()}
            options={[String.raw`$\frac{1}{2}$`, 'Plain']}
            searchLabel="Search"
            value={0}
          />
          <Choice
            emptyLabel="Empty"
            kind="select"
            label={String.raw`下拉 $a$`}
            locale="zh-CN"
            onValueChange={jest.fn()}
            options={[String.raw`$\sqrt{3}$`]}
            searchLabel="Search"
            value={0}
          />
          <CardText>{String.raw`正文 $x$`}</CardText>
          <CardText>{42}</CardText>
          <Caption>{String.raw`注脚 $y$`}</Caption>
          <Description>{String.raw`描述 $z$`}</Description>
          <Heading>{String.raw`标题 $h$`}</Heading>
          <NoticeLine text="No formula" title="Tip" tone="info" />
          <NoticeLine text={String.raw`提示 $\pi$`} title={String.raw`公式 $e$`} tone="warning" />
          <Disclosure title="Plain details">Plain body</Disclosure>
          <Disclosure title={String.raw`提示 $\theta$`}>{String.raw`解析 $\sin\theta$`}</Disclosure>
          <Action
            detail={String.raw`• 答案 = $\frac{1}{2}$`}
            label="Submit"
            onPress={jest.fn()}
            variant="primary"
          />
        </>,
      );
    });

    const mathNodes = renderer.root.findAllByType('EnrichedMarkdownText' as never);
    expect(mathNodes.map((node) => node.props.markdown)).toEqual([
      String.raw`选择 $\cos(\alpha+\beta)$`,
      String.raw`$\frac{1}{2}$`,
      '下拉 $a$',
      String.raw`$\sqrt{3}$`,
      '正文 $x$',
      '注脚 $y$',
      '描述 $z$',
      '标题 $h$',
      '公式 $e$',
      String.raw`提示 $\pi$`,
      String.raw`提示 $\theta$`,
      String.raw`解析 $\sin\theta$`,
      String.raw`• 答案 = $\frac{1}{2}$`,
    ]);

    const triggers = renderer.root.findAllByType('AccordionTrigger' as never);
    expect(triggers[0].props.children).toBe('Plain details');
    expect(typeof triggers[1].props.children).toBe('object');
  });
});
