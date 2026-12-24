import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { MessageListItem } from '@/frontend/components/Message';

import {
  AssistantMessageUsage,
  MessageUsageMenuContext,
  RemoteAssistantMessageUsage,
} from '../AssistantMessageUsage';

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    MessageMenu: jest.requireActual('@test/cherry-ui').messageMenu(),
    MessageFooter: {
      Usage: (props: object) => createElement('MessageFooterUsage', props),
    },
  };
});

jest.mock('../MessageUsageDetail', () => {
  const { createElement } = jest.requireActual('react');
  return {
    LocalMessageUsageDetail: (props: object) => createElement('LocalMessageUsageDetail', props),
    MessageUsageDetail: (props: object) => createElement('MessageUsageDetail', props),
  };
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { resolvedLanguage: 'zh-CN', language: 'zh-CN' },
    t: (key: string, params?: Record<string, string>) => {
      switch (key) {
        case 'chat.messageUsage.tokensValue':
          return `${params?.value} Tokens`;
        case 'chat.messageUsage.durationSeconds':
          return `${params?.seconds}秒`;
        case 'chat.messageUsage.durationMinutesSeconds':
          return `${params?.minutes}分${params?.seconds}秒`;
        case 'chat.messageUsage.title':
          return '消息用量详情';
        default:
          return key;
      }
    },
  }),
}));

describe('AssistantMessageUsage', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('menu metadata keeps elapsed seconds and hands detail ownership to the row', () => {
    const show = jest.fn();
    act(() => {
      renderer = create(
        <MessageUsageMenuContext value={show}>
          <AssistantMessageUsage
            message={createMessage({
              stats: {
                totalTokens: 27300,
                runtimeTiming: { startedAt: 1000, completedAt: 93000, spans: [] },
              },
            })}
          />
        </MessageUsageMenuContext>,
      );
    });
    const info = renderer!.root.findByType('MessageMenuInfo' as never);
    expect(info.props.label).toBe('27.3k Tokens · 92秒');
    act(() => info.props.onPress());
    expect(show).toHaveBeenCalledWith(expect.any(Function));
    expect(renderer!.root.findAllByType('LocalMessageUsageDetail' as never)).toHaveLength(0);
  });

  test('omits usage while pending and supplies progressive candidates once settled', () => {
    act(() => {
      renderer = create(
        <AssistantMessageUsage
          message={createMessage({ status: 'pending', stats: { totalTokens: 42 } })}
        />,
      );
    });
    expect(renderer!.toJSON()).toBeNull();

    act(() => {
      renderer!.update(
        <AssistantMessageUsage
          message={createMessage({
            stats: {
              totalTokens: 27_300,
              runtimeTiming: { startedAt: 1_000, completedAt: 93_000, spans: [] },
            },
          })}
        />,
      );
    });

    const trigger = renderer!.root.findByType('MessageFooterUsage' as never);
    expect(trigger.props).toMatchObject({
      accessibilityHint: 'chat.messageUsage.openHint',
      accessibilityLabel: '27.3k Tokens · 1分32秒',
      candidates: ['27.3k · 1分32秒', '27.3k Tokens', '27.3k'],
      testID: 'assistant-message-usage',
    });

    act(() => trigger.props.onPress());
    expect(renderer!.root.findAllByType('LocalMessageUsageDetail' as never)).toHaveLength(1);
  });

  test('closes an open detail sheet when the row recycles to another message without resurrecting it later', () => {
    act(() => {
      renderer = create(
        <AssistantMessageUsage
          message={createMessage({ id: 'msg-1', stats: { totalTokens: 1200 } })}
        />,
      );
    });

    act(() => renderer!.root.findByType('MessageFooterUsage' as never).props.onPress());
    expect(renderer!.root.findAllByType('LocalMessageUsageDetail' as never)).toHaveLength(1);

    act(() => {
      renderer!.update(
        <AssistantMessageUsage
          message={createMessage({ id: 'msg-2', stats: { totalTokens: 500 } })}
        />,
      );
    });
    expect(renderer!.root.findAllByType('LocalMessageUsageDetail' as never)).toHaveLength(0);

    act(() => {
      renderer!.update(
        <AssistantMessageUsage
          message={createMessage({ id: 'msg-1', stats: { totalTokens: 1200 } })}
        />,
      );
    });
    expect(renderer!.root.findAllByType('LocalMessageUsageDetail' as never)).toHaveLength(0);
  });

  test('supplies progressive candidates for remote usage and omits pending remote messages', () => {
    act(() => {
      renderer = create(
        <RemoteAssistantMessageUsage
          message={createMessage({ status: 'pending', usage: { totalTokens: 100 } })}
        />,
      );
    });
    expect(renderer!.toJSON()).toBeNull();

    act(() => {
      renderer!.update(
        <RemoteAssistantMessageUsage
          message={createMessage({
            usage: { totalTokens: 12_500, outputTokens: 2_500, durationMs: 5_000 },
          })}
        />,
      );
    });

    const trigger = renderer!.root.findByType('MessageFooterUsage' as never);
    expect(trigger.props).toMatchObject({
      accessibilityLabel: '12.5k Tokens · 5秒',
      candidates: ['12.5k · 5秒', '12.5k Tokens', '12.5k'],
      testID: 'assistant-message-usage',
    });

    act(() => trigger.props.onPress());
    expect(renderer!.root.findAllByType('MessageUsageDetail' as never)).toHaveLength(1);
  });
});

function createMessage(overrides: Partial<MessageListItem> = {}): MessageListItem {
  return {
    data: { parts: [{ type: 'text', text: 'Answer' }] },
    id: 'assistant-1',
    role: 'assistant',
    status: 'success',
    ...overrides,
  };
}
