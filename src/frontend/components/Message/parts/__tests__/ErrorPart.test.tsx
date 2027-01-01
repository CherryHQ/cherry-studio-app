import * as Clipboard from 'expo-clipboard';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CherryMessagePart } from '@/shared/data/types/message';

import { ErrorPart } from '../ErrorPart';
import { MessageFailureReportProvider } from '../MessageFailureReportContext';

jest.mock('@/frontend/data', () => ({
  useQuery: () => ({ data: [{ id: 'deepseek', name: 'DeepSeek' }] }),
}));
jest.mock('@/frontend/hooks/useCloud', () => ({
  useCloud: () => ({
    state: { phase: 'loading', account: null, models: [], plans: null, isRefreshing: false },
  }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { provider?: string }) =>
      typeof params?.provider === 'string' ? `${key}:${params.provider}` : key,
  }),
}));

jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [0] }));
jest.mock('@cherrystudio/ui/utils', () => ({ normalizeFontSizeStep: (step: number) => step }));
jest.mock('@cherrystudio/app-icons/icons/copy', () => jest.requireActual('react-native').View);
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn().mockResolvedValue(true) }));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Button: Object.assign((props: object) => createElement('Button', props), {
      Label: (props: object) => createElement('ButtonLabel', props),
    }),
    CodeBlock: ({
      code,
      copyLabel,
      onCopy,
      title,
    }: ComponentProps<typeof import('@cherrystudio/ui/components').CodeBlock>) =>
      createElement(
        'MessagePartTextSection',
        { title },
        createElement('MessagePartTextBody', { value: code }),
        createElement('Button', {
          accessibilityHint: title,
          accessibilityLabel: copyLabel,
          onPress: () => onCopy(code),
        }),
      ),
    useToast: () => ({ toast: { show: jest.fn() } }),
    MessagePart: {
      Detail: (props: object) => createElement('MessagePartDetail', props),
      Error: (props: object) => createElement('MessagePartError', props),
      Section: ({
        action,
        children,
        ...props
      }: {
        action?: ReactNode;
        children?: ReactNode;
        title?: string;
      }) => createElement('MessagePartTextSection', props, children, action),
      TextBody: (props: object) => createElement('MessagePartTextBody', props),
      ValueSection: (props: object) => createElement('MessagePartValueSection', props),
    },
  };
});

type ErrorPartInput = Extract<CherryMessagePart, { type: 'data-error' }>;

function errorPart(data: ErrorPartInput['data']): ErrorPartInput {
  return { type: 'data-error', data } as ErrorPartInput;
}

describe('ErrorPart', () => {
  test('renders actionable local copy instead of provider diagnostics for auth failures', () => {
    const renderer = render(
      <ErrorPart
        part={errorPart({
          code: 'EXECUTION_FAILED',
          message: 'Incorrect API key provided: sk-***',
          reasonCode: 'auth',
          retryable: false,
          source: { layer: 'provider', code: 'invalid_api_key' },
        })}
      />,
    );

    const props = renderer.root.findByType('MessagePartError').props;
    expect(props.title).toBe('chat.errorPart.reason.auth');
    expect(props.message).toBe('chat.errorPart.message.auth');
  });

  test.each([
    [
      {
        reasonCode: 'unknown',
        source: { layer: 'provider', code: 'non_streaming_mode_unsupported' },
      },
      'streamingRequired',
      'streamingRequired',
    ],
    [
      { reasonCode: 'quota', context: { providerId: 'deepseek' } },
      'quota',
      'providerQuota:DeepSeek',
    ],
    [{ reasonCode: 'quota', context: { providerId: 'removed' } }, 'quota', 'quota'],
    [
      {
        reasonCode: 'invalid_input',
        source: { layer: 'provider', code: 'invalid_request_error' },
        context: { statusCode: 400, responseBody: '{"error":{"param":"tools"}}' },
      },
      'invalidInput',
      'rejectedParameter',
    ],
    [{ reasonCode: 'model_not_found' }, 'modelNotFound', 'modelNotFound'],
    [
      { reasonCode: 'network', source: { layer: 'provider', code: 'stream_disconnected' } },
      'streamInterrupted',
      'streamInterrupted',
    ],
    [
      {
        reasonCode: 'unknown',
        source: { layer: 'provider', code: 'invalid_request_error' },
        context: { statusCode: 400 },
      },
      'requestRejected',
      'requestRejected',
    ],
  ] as const)('uses the confirmed failure facts for %j', (data, title, message) => {
    const renderer = render(
      <ErrorPart
        part={errorPart({
          code: 'EXECUTION_FAILED',
          message: 'Private provider response',
          retryable: true,
          ...data,
        })}
      />,
    );
    const props = renderer.root.findByType('MessagePartError').props;
    expect(props.title).toBe(`chat.errorPart.reason.${title}`);
    expect(props.message).toBe(`chat.errorPart.message.${message}`);
  });

  test.each([
    ['HTTP 413 Payload Too Large', undefined, 'payloadTooLarge'],
    ['413 image_too_large', undefined, 'attachmentTooLarge'],
    ['HTTP 413', '{"error":{"code":"file_too_large"}}', 'attachmentTooLarge'],
  ])('renders a concise terminal message for %s', (message, responseBody, messageKey) => {
    const renderer = render(
      <ErrorPart
        part={errorPart({
          code: 'EXECUTION_FAILED',
          message,
          reasonCode: 'payload_too_large',
          retryable: true,
          context: { statusCode: 413, ...(responseBody === undefined ? {} : { responseBody }) },
        })}
      />,
    );
    const props = renderer.root.findByType('MessagePartError').props;
    expect(props.title).toBe('chat.errorPart.reason.payloadTooLarge');
    expect(props.message).toBe(`chat.errorPart.message.${messageKey}`);
    expect(props.actions).toBeUndefined();
    expect(renderer.root.findAllByType('Button')).toHaveLength(0);
  });

  test.each([true, false])(
    'offers context reduction before retrying an oversized input (retryable: %s)',
    (retryable) => {
      const renderer = render(
        <ErrorPart
          part={errorPart({
            code: 'EXECUTION_FAILED',
            message: 'Request failed',
            reasonCode: 'context_length',
            retryable,
            source: { layer: 'provider', code: 'input_too_long' },
          })}
        />,
      );

      const props = renderer.root.findByType('MessagePartError').props;
      expect(props.title).toBe('chat.errorPart.reason.contextLength');
      expect(props.message).toBe('chat.errorPart.message.contextLength');
    },
  );

  test('replaces app-owned diagnostic messages with translated copy', () => {
    const renderer = render(
      <ErrorPart
        part={errorPart({
          code: 'EXECUTION_FAILED',
          message: 'The runtime ended without a terminal event.',
          reasonCode: 'internal',
          retryable: false,
          source: { layer: 'host', code: 'missing_terminal_event' },
        })}
      />,
    );

    const props = renderer.root.findByType('MessagePartError').props;
    expect(props.title).toBe('chat.errorPart.reason.internal');
    expect(props.message).toBe('chat.errorPart.message');
  });

  test('tells the user a retryable failure can be retried', () => {
    const renderer = render(
      <ErrorPart
        part={errorPart({
          code: 'EXECUTION_FAILED',
          message: 'Stream ended early.',
          reasonCode: 'stream_interrupted',
          retryable: true,
          source: { layer: 'runtime' },
        })}
      />,
    );

    expect(renderer.root.findByType('MessagePartError').props.message).toBe(
      'chat.errorPart.retryable',
    );
  });

  test('renders an interrupted turn by its protocol code', () => {
    const renderer = render(
      <ErrorPart
        part={errorPart({
          code: 'INTERRUPTED',
          message: 'The app restarted before this turn finished.',
          reasonCode: 'unknown',
          retryable: true,
          source: { layer: 'host', code: 'INTERRUPTED' },
        })}
      />,
    );

    const props = renderer.root.findByType('MessagePartError').props;
    expect(props.title).toBe('chat.errorPart.interrupted.title');
    expect(props.message).toBe('chat.errorPart.interrupted.message');
    expect(props.onPress).toBeUndefined();
  });

  test('opens a detail sheet with the diagnostic message and failure facts on request', () => {
    const renderer = render(
      <ErrorPart
        part={errorPart({
          code: 'EXECUTION_FAILED',
          message: '{"error":{"message":"Insufficient credits","request_id":"req-1"}}',
          reasonCode: 'quota',
          retryable: false,
          source: { layer: 'provider', name: 'AI_APICallError', code: 'insufficient_credit' },
          context: {
            statusCode: 403,
            providerId: 'cherryin',
            modelId: 'gpt-test',
            responseBody: '{"error":"insufficient_credit"}',
          },
        })}
      />,
    );

    expect(renderer.root.findAllByType('MessagePartDetail')).toHaveLength(0);
    const errorProps = renderer.root.findByType('MessagePartError').props;
    expect(errorProps.accessibilityHint).toBe('chat.errorPart.detail.hint');
    act(() => errorProps.onPress());

    const detail = renderer.root.findByType('MessagePartDetail');
    expect(detail.props.title).toBe('chat.errorPart.detail.title');
    const textSections = detail.findAllByType('MessagePartTextSection');
    expect(
      textSections.map((section) => [
        section.props.title,
        section.findByType('MessagePartTextBody').props.value,
      ]),
    ).toEqual([
      [
        'chat.errorPart.detail.message',
        '{"error":{"message":"Insufficient credits","request_id":"req-1"}}',
      ],
      ['chat.errorPart.detail.responseBody', '{"error":"insufficient_credit"}'],
    ]);
    expect(detail.findByType('MessagePartValueSection').props.value).toEqual({
      'chat.errorPart.detail.reason': 'quota',
      'chat.errorPart.detail.source': 'provider \u00B7 insufficient_credit',
      'chat.errorPart.detail.name': 'AI_APICallError',
      'chat.errorPart.detail.status': 403,
      'chat.errorPart.detail.provider': 'cherryin',
      'chat.errorPart.detail.model': 'gpt-test',
    });

    act(() => detail.props.onClose());
    expect(renderer.root.findAllByType('MessagePartDetail')).toHaveLength(0);
  });

  test('displays the upstream code alongside the source type and copies the response', async () => {
    // Synthetic 503 response fixture with a structured parameter path.
    const responseBody =
      '{"error":{"type":"api_error","err_code":-10003,"param":"thinking.display","message":"Parameter error."}}';
    const renderer = render(
      <ErrorPart
        part={errorPart({
          code: 'EXECUTION_FAILED',
          message: 'Parameter error.',
          reasonCode: 'provider_unavailable',
          retryable: true,
          source: { layer: 'provider', code: 'api_error' },
          context: { statusCode: 503, responseBody },
        })}
      />,
    );

    act(() => renderer.root.findByType('MessagePartError').props.onPress());
    const detail = renderer.root.findByType('MessagePartDetail');
    expect(detail.findByType('MessagePartValueSection').props.value).toMatchObject({
      'chat.errorPart.detail.source': 'provider · api_error',
      'chat.errorPart.detail.providerCode': '-10003',
      'chat.errorPart.detail.status': 503,
    });
    const copy = detail.findByProps({
      accessibilityHint: 'chat.errorPart.detail.responseBody',
      accessibilityLabel: 'chat.tool.copyFullText',
    });
    await act(async () => copy.props.onPress());
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(responseBody);
  });

  test('shows provider rejection copy and opens its details and actions without an HTTP status', () => {
    const failure = errorPart({
      code: 'EXECUTION_FAILED',
      message: 'Invalid provider parameter',
      reasonCode: 'unknown',
      retryable: false,
      source: { layer: 'provider', code: 'invalid_request_error' },
    });
    const onReport = jest.fn();
    const renderer = render(
      <MessageFailureReportProvider onReport={onReport}>
        <ErrorPart messageId="message-1" part={failure} />
      </MessageFailureReportProvider>,
    );
    const error = renderer.root.findByType('MessagePartError').props;
    expect(error.title).toBe('chat.errorPart.reason.requestRejected');
    expect(error.message).toBe('chat.errorPart.message.requestRejected');
    act(() => error.onPress());
    const detail = renderer.root.findByType('MessagePartDetail');
    expect(detail.findByType('MessagePartValueSection').props.value).toEqual({
      'chat.errorPart.detail.reason': 'unknown',
      'chat.errorPart.detail.source': 'provider · invalid_request_error',
    });
    const action = detail.props.headerAction;
    expect(action.props.testID).toBe('error-part-detail-report');
    act(() => action.props.onPress());
    expect(onReport).toHaveBeenLastCalledWith('message-1', undefined);
    const diagnosis = detail.props.footer;
    expect(diagnosis.props.testID).toBe('error-part-detail-diagnose');
    act(() => diagnosis.props.onPress());
    expect(onReport).toHaveBeenLastCalledWith('message-1', 'diagnosis');

    const standalone = render(<ErrorPart messageId="message-1" part={failure} />);
    act(() => standalone.root.findByType('MessagePartError').props.onPress());
    expect(standalone.root.findByType('MessagePartDetail').props.headerAction).toBeUndefined();
    expect(standalone.root.findByType('MessagePartDetail').props.footer).toBeUndefined();
  });

  test.each([false, true])(
    'shows provider-attributed content_filter guidance and safety details (retryable: %s)',
    (retryable) => {
      const renderer = render(
        <ErrorPart
          part={errorPart({
            code: 'EXECUTION_FAILED',
            message: 'Provider stopped with: SAFETY',
            reasonCode: 'content_filter',
            retryable,
            source: { layer: 'provider', code: 'provider_error' },
            context: { finishReason: 'SAFETY' },
          })}
        />,
      );

      const props = renderer.root.findByType('MessagePartError').props;
      expect(props.title).toBe('chat.errorPart.reason.contentFilter');
      expect(props.message).toBe('chat.errorPart.message.contentFilter');
      act(() => props.onPress());
      const detail = renderer.root.findByType('MessagePartDetail');
      expect(detail.findByType('MessagePartValueSection').props.value).toMatchObject({
        'chat.errorPart.detail.reason': 'content_filter',
        'chat.errorPart.detail.finishReason': 'SAFETY',
      });
    },
  );

  test('never uses raw names or codes as the title', () => {
    const renderer = render(
      <ErrorPart
        part={errorPart({
          code: 'EXECUTION_FAILED',
          message: 'boom',
          name: 'TypeError',
          retryable: false,
        })}
      />,
    );

    const props = renderer.root.findByType('MessagePartError').props;
    expect(props.title).toBe('chat.errorPart.title');
    expect(props.message).toBe('chat.errorPart.message');
  });
});

function render(element: ReactElement): ReactTestRenderer {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(element);
  });
  return renderer as ReactTestRenderer;
}
