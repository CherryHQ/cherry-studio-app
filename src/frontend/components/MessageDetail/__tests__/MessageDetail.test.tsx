import * as Clipboard from 'expo-clipboard';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MessageDetailValue } from '../MessageDetail';

const mockToast = jest.fn();
let capturedCodeProps: { code: string; onCopy: (code: string) => void } | undefined;

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(async () => undefined),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [0] }));
jest.mock('@cherrystudio/ui/utils', () => ({ normalizeFontSizeStep: (value: number) => value }));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const { formatMessagePartValue, hasMessagePartValue } = jest.requireActual(
    '../../../../../packages/ui/src/components/message-part/utils/message-part-value',
  );
  return {
    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Button: () => null,
    CodeBlock: (props: { code: string; onCopy: (code: string) => void }) => {
      capturedCodeProps = props;
      return createElement(View, { testID: 'code-block' });
    },
    MessagePart: {
      Section: ({ action, children }: { action?: unknown; children?: unknown }) =>
        createElement(View, null, action, children),
      TextBody: () => null,
    },
    formatMessagePartValue,
    hasMessagePartValue,
    useToast: () => ({ toast: { show: mockToast } }),
  };
});

describe('MessageDetailValue', () => {
  let renderer: ReactTestRenderer;
  afterEach(() => {
    act(() => renderer?.unmount());
    jest.clearAllMocks();
    capturedCodeProps = undefined;
  });

  it('truncates only the rendered preview while Copy All copies the full payload (M-B14)', async () => {
    const payload = { diff: 'a'.repeat(30_000), tail: 'END_MARKER' };
    const expectedFull = JSON.stringify(payload, null, 2);

    act(() => {
      renderer = create(<MessageDetailValue title="Arguments" value={payload} />);
    });

    expect(capturedCodeProps).toBeDefined();
    expect(capturedCodeProps!.code.length).toBeLessThan(expectedFull.length);
    expect(capturedCodeProps!.code).not.toContain('END_MARKER');

    await act(async () => {
      await capturedCodeProps!.onCopy(capturedCodeProps!.code);
    });

    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(expectedFull);
  });

  it('defers full traversal and serialization until the copy action', async () => {
    const readTail = jest.fn(() => 'copy-only');
    const payload = {
      diff: 'a'.repeat(50_000),
      get tail() {
        return readTail();
      },
    };
    act(() => {
      renderer = create(<MessageDetailValue title="Arguments" value={payload} />);
    });

    expect(capturedCodeProps!.code.length).toBeLessThanOrEqual(24_000);
    expect(readTail).not.toHaveBeenCalled();
    await act(async () => capturedCodeProps!.onCopy(capturedCodeProps!.code));
    expect(readTail).toHaveBeenCalledTimes(1);
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
      expect.stringContaining('"tail": "copy-only"'),
    );
  });
});
