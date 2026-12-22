import { BottomSheet, Button } from '@cherrystudio/ui/components';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  type AgentPickerItem,
  AgentPickerSheet,
  type AgentPickerSheetProps,
} from '../AgentPickerSheet';

jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));

jest.mock('@cherrystudio/ui/components', () => ({
  Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

  IdentityChoice: jest.requireActual('@cherrystudio/ui/components').IdentityChoice,

  Picker: jest.requireActual('@cherrystudio/ui/components').Picker,

  Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
  BottomSheet: ({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) => (
    <>
      {children}
      {footer}
    </>
  ),
  Button: Object.assign(({ children }: { children: React.ReactNode }) => children, {
    Label: () => null,
  }),
  TactilePressable: jest.requireActual('react-native').Pressable,
}));
jest.mock('@/frontend/components/Avatar', () => ({ AgentAvatar: () => null }));
jest.mock('@/frontend/components/Policy', () => ({
  ManagedMark: () => null,
  useManagedLabel: (label: string) => label,
  withResourcePolicy: (component: unknown) => component,
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const catalog: AgentPickerSheetProps['catalog'] = {
  items: [
    { id: 'alpha', name: 'Alpha', configuration: 'unknown' },
    { id: 'beta', name: 'Beta', configuration: 'unknown' },
    { id: 'gamma', name: 'Gamma', configuration: 'unknown' },
  ],
  isError: false,
  isLoading: false,
  refetch: jest.fn(),
};

describe('AgentPickerSheet dismissal', () => {
  let tree: ReactTestRenderer;
  const props = {
    catalog,
    currentAgentId: 'beta',
    open: true,
    onClose: jest.fn(),
    onClosed: jest.fn(),
    onCreate: jest.fn(),
    onEdit: jest.fn(),
    onSelect: jest.fn(),
  } satisfies AgentPickerSheetProps;

  const update = (overrides: Partial<AgentPickerSheetProps>) =>
    act(() => tree.update(<AgentPickerSheet {...props} {...overrides} />));
  const sheet = () => tree.root.findByType(BottomSheet);
  const rows = () => tree.root.findAllByProps({ accessibilityRole: 'radio' });
  const rowOrder = () => Array.from(new Set(rows().map((row) => row.props.accessibilityLabel)));
  const gamma = () => rows().find((row) => row.props.accessibilityLabel === 'Gamma')!;
  const edit = () =>
    act(() => tree.root.findByProps({ accessibilityLabel: 'common.edit: Beta' }).props.onPress());

  beforeEach(() => {
    jest.clearAllMocks();
    act(() => {
      tree = create(<AgentPickerSheet {...props} />);
    });
  });

  afterEach(() => act(() => tree.unmount()));

  it('selects immediately, keeps the opening order during dismissal and repins on reopen', () => {
    expect(rowOrder()).toEqual(['Beta', 'Alpha', 'Gamma']);
    act(() => gamma().props.onPress());
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onSelect).toHaveBeenCalledWith('gamma', catalog.items[2]);

    update({ open: false, currentAgentId: 'gamma' });
    expect(rowOrder()).toEqual(['Beta', 'Alpha', 'Gamma']);
    expect(gamma().props.accessibilityState.checked).toBe(true);
    act(() => sheet().props.onClosed());

    update({ currentAgentId: 'gamma' });
    expect(rowOrder()).toEqual(['Gamma', 'Alpha', 'Beta']);
  });

  it.each(['edit', 'create'] as const)(
    'runs %s at settlement before notifying the caller',
    (action) => {
      if (action === 'edit') edit();
      else act(() => tree.root.findByType(Button).props.onPress());

      expect(props.onClose).toHaveBeenCalledTimes(1);
      expect(props.onEdit).not.toHaveBeenCalled();
      expect(props.onCreate).not.toHaveBeenCalled();
      update({ open: false });
      const callback = action === 'edit' ? props.onEdit : props.onCreate;
      props.onClosed.mockImplementationOnce(() => expect(callback).toHaveBeenCalledTimes(1));
      act(() => sheet().props.onClosed());

      expect(callback).toHaveBeenCalledWith(...(action === 'edit' ? ['beta'] : []));
      expect(props.onClosed).toHaveBeenCalledTimes(1);
    },
  );

  it('discards an unfinished edit when the picker reopens', () => {
    edit();
    update({ open: false });
    const settleInterruptedClose = sheet().props.onClosed;
    update({ currentAgentId: 'alpha' });
    act(() => settleInterruptedClose());
    expect(props.onEdit).not.toHaveBeenCalled();

    update({ open: false, currentAgentId: 'alpha' });
    act(() => sheet().props.onClosed());
    expect(props.onEdit).not.toHaveBeenCalled();
  });

  it('ignores concurrent selection after edit starts and cancels pending edit if currentAgentId changes mid-close', () => {
    edit();
    act(() => gamma().props.onPress());
    expect(props.onSelect).not.toHaveBeenCalled();

    update({ open: false, currentAgentId: 'gamma' });
    act(() => sheet().props.onClosed());
    expect(props.onEdit).not.toHaveBeenCalled();
  });

  it('shows agent.model.none when an Agent has configuration unavailable and no modelName', () => {
    update({
      catalog: {
        ...catalog,
        items: [{ id: 'no-model', name: 'PC Agent', configuration: 'unavailable' }],
      },
    });

    const texts = tree.root.findAllByType('Text' as never).map((node) => node.props.children);
    expect(texts).toContain('agent.model.none');
    expect(texts).not.toContain('remoteAgent.agentNoModel');
  });

  it('delegates row avatar rendering to renderAvatar when provided', () => {
    const { createElement } = jest.requireActual<typeof import('react')>('react');
    const renderAvatar = jest.fn((agent: AgentPickerItem, size: number) =>
      createElement('CustomAvatar', { agentId: agent.id, size }),
    );
    update({ renderAvatar });

    const avatars = tree.root.findAllByType('CustomAvatar' as never);
    expect(avatars.map((node) => node.props.agentId)).toEqual(['beta', 'alpha', 'gamma']);
    expect(renderAvatar).toHaveBeenCalledWith(catalog.items[1], expect.any(Number));
  });
});
