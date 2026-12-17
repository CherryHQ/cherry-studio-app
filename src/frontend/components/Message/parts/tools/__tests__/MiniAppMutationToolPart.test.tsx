import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MiniAppMutationToolPart } from '../MiniAppMutationToolPart';
import type { ToolMessagePart } from '../toolPartState';

const mockPush = jest.fn();
const mockUndoMutation = jest.fn();
const mockToastShow = jest.fn();
let mockMutations: { id: string; undoneAt: number | null }[] = [];

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
  }),
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
}));

jest.mock('@cherrystudio/app-icons/icons/check', () => {
  const { createElement } = jest.requireActual('react');
  return (props: object) => createElement('CheckIcon', props);
});

jest.mock('@cherrystudio/app-icons/icons/chevron-right', () => {
  const { createElement } = jest.requireActual('react');
  return (props: object) => createElement('ChevronRightIcon', props);
});

jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/background-press', () =>
  jest.requireActual('@test/cherry-ui').forward('BackgroundPressExclusion'),
);

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const Button = Object.assign((props: object) => createElement('Button', props), {
    Label: (props: object) => createElement('ButtonLabel', props),
  });
  return {
    TaskCard: jest.requireActual('@cherrystudio/ui/components').TaskCard,
    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,
    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    BackgroundPressExclusion: (props: object) => createElement('BackgroundPressExclusion', props),
    Button,
    useToast: () => ({ toast: { show: mockToastShow } }),
  };
});

jest.mock('@/frontend/components/MiniAppBadge', () => {
  const { createElement } = jest.requireActual('react');
  return {
    MiniAppBadge: (props: object) => createElement('MiniAppBadge', props),
  };
});

jest.mock('@/frontend/hooks/miniApps', () => ({
  useMiniAppActions: () => ({ undoMutation: mockUndoMutation }),
  useMiniAppMutationsLog: () => ({ data: mockMutations }),
}));

jest.mock('../GenericToolPart', () => {
  const { createElement } = jest.requireActual('react');
  return {
    GenericToolPart: (props: object) => createElement('GenericToolPart', props),
  };
});

function makeMutationPart(overrides: Partial<ToolMessagePart> = {}): ToolMessagePart {
  return {
    type: 'dynamic-tool',
    toolName: 'miniapp_mutate',
    toolCallId: 'call-1',
    state: 'output-available',
    input: { app_id: 'app-1', operation: 'table_insert' },
    output: {
      status: 'ok',
      appId: 'app-1',
      appName: 'Water Tracker',
      appIcon: 'heart-pulse',
      appTone: 'teal',
      mutationId: 'mut-1',
      opKind: 'table.insert',
      summary: 'Added 250ml water',
      affectedCount: 1,
      undoable: true,
      table: 'logs',
      rowId: 'row-1',
    },
    ...overrides,
  } as ToolMessagePart;
}

describe('MiniAppMutationToolPart', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMutations = [{ id: 'mut-1', undoneAt: null }];
    mockUndoMutation.mockResolvedValue({
      undone: true,
      mutationId: 'mut-1',
      summary: 'Added 250ml water',
      opKind: 'table.insert',
    });
  });

  it('falls back to GenericToolPart while running or on non-receipt output', () => {
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(
        <MiniAppMutationToolPart
          part={makeMutationPart({ state: 'input-available', output: undefined })}
        />,
      );
    });
    expect(renderer!.root.findAllByType('GenericToolPart' as never)).toHaveLength(1);
    act(() => renderer?.unmount());
  });

  it('keeps the open action but hides undo after a newer edit', () => {
    mockMutations.unshift({ id: 'mut-2', undoneAt: null });
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(<MiniAppMutationToolPart part={makeMutationPart()} />);
    });
    expect(renderer!.root.findAllByProps({ testID: 'mini-app-receipt-undo-button' })).toHaveLength(
      0,
    );
    expect(renderer!.root.findByProps({ testID: 'mini-app-receipt-open-secondary' })).toBeTruthy();
    act(() => renderer?.unmount());
  });

  it('renders native receipt with one-tap undo and direct open navigation', async () => {
    let renderer: ReactTestRenderer | undefined;
    act(() => {
      renderer = create(<MiniAppMutationToolPart part={makeMutationPart()} />);
    });

    const openBtn = renderer!.root.findByProps({ testID: 'mini-app-receipt-open-button' });
    act(() => {
      openBtn.props.onPress();
    });
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/mini-apps/[appId]',
      params: { appId: 'app-1' },
    });

    const undoBtn = renderer!.root.findByProps({ testID: 'mini-app-receipt-undo-button' });
    await act(async () => {
      await undoBtn.props.onPress();
    });

    expect(mockUndoMutation).toHaveBeenCalledWith('app-1', 'mut-1', 'user');
    expect(mockToastShow).toHaveBeenCalledWith({
      label: 'miniApps.history.undoneToast',
      variant: 'success',
    });
    expect(renderer!.root.findAllByProps({ testID: 'mini-app-receipt-undo-button' })).toHaveLength(
      0,
    );
    act(() => renderer?.unmount());
  });
});
