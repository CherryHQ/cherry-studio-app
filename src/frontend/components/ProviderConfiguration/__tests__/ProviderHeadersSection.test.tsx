import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ProviderConfigurationValue } from '@/frontend/types/providerConfiguration';

import { ProviderHeadersSection } from '../components/ProviderHeadersSection';

let mockCanEdit = true;
let mockRevealsSecrets = true;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@cherrystudio/app-icons/icons/plus', () => {
  const { createElement } = jest.requireActual('react');
  return function PlusIcon(props: object) {
    return createElement('PlusIcon', props);
  };
});

jest.mock('@cherrystudio/ui/layout', () => {
  const { createElement } = jest.requireActual('react');
  const host =
    (name: string) =>
    ({ children, ...props }: { children?: ReactNode }) =>
      createElement(name, props, children);
  return {
    ContentStack: host('ContentStack'),
    Inline: host('Inline'),
  };
});

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  const host =
    (name: string) =>
    ({ children, footer, ...props }: { children?: ReactNode; footer?: ReactNode }) =>
      createElement(name, props, children, footer);
  return {
    BottomSheet: host('BottomSheet'),
    Button: host('Button'),
    Glyph: host('Glyph'),
    Input: host('Input'),
    Section: Object.assign(host('Section'), {
      Item: host('SectionItem'),
    }),
    SheetContent: { Fields: host('SheetFields') },
    TextField: Object.assign(host('TextField'), {
      Error: host('TextFieldError'),
      Label: host('TextFieldLabel'),
    }),
    Typography: {
      Body: host('TypographyBody'),
      Description: host('TypographyDescription'),
    },
  };
});

jest.mock('@/frontend/components/Policy', () => ({
  withPolicy:
    <TProps extends object>(
      Component: React.ComponentType<TProps>,
      selector: (policy: {
        canEdit: (field: string) => boolean;
        revealsSecrets: boolean;
      }) => Partial<TProps>,
    ) =>
    (props: TProps) => (
      <Component
        {...selector({
          canEdit: () => mockCanEdit,
          revealsSecrets: mockRevealsSecrets,
        })}
        {...props}
      />
    ),
}));

function makeValue(
  overrides: Partial<ProviderConfigurationValue> = {},
): ProviderConfigurationValue {
  return {
    actions: {
      addApiKey: jest.fn().mockResolvedValue(true),
      removeApiKey: jest.fn().mockResolvedValue(true),
      rename: jest.fn().mockResolvedValue(true),
      reorderApiKeys: jest.fn().mockResolvedValue(true),
      setAvatar: jest.fn().mockResolvedValue(true),
      setBaseUrl: jest.fn().mockResolvedValue(true),
      setDefaultEndpoint: jest.fn().mockResolvedValue(true),
      setEndpointUrl: jest.fn().mockResolvedValue(true),
      setExtraHeaders: jest.fn().mockResolvedValue(true),
      setLogoKey: jest.fn().mockResolvedValue(true),
      updateApiKey: jest.fn().mockResolvedValue(true),
    },
    address: { kind: 'none' },
    apiKeys: [],
    avatarUri: null,
    extraHeaders: {},
    isBusy: false,
    logoKey: null,
    name: 'Command Code',
    providerId: 'command-code',
    ...overrides,
  };
}

describe('ProviderHeadersSection', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockCanEdit = true;
    mockRevealsSecrets = true;
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  const byTestId = (testID: string) => renderer!.root.findByProps({ testID });

  it('adds, edits, and removes headers via BottomSheet', async () => {
    const setExtraHeaders = jest.fn().mockResolvedValue(true);
    const value = makeValue({
      actions: { ...makeValue().actions, setExtraHeaders },
      extraHeaders: { 'CommandCode-Session-Id': 'uuid-1' },
    });

    act(() => {
      renderer = create(<ProviderHeadersSection value={value} />);
    });

    // Existing row shows code-formatted value
    const row = byTestId('provider-header-row-CommandCode-Session-Id');
    expect(row.props.description.props.format).toBe('code');
    expect(row.props.description.props.children).toBe('uuid-1');

    // Add a new header
    act(() => byTestId('provider-header-add').props.onPress());
    act(() => byTestId('provider-header-name-input').props.onChangeText('X-Tenant'));
    act(() => byTestId('provider-header-value-input').props.onChangeText('acme'));
    await act(async () => {
      byTestId('provider-header-submit').props.onPress();
    });
    expect(setExtraHeaders).toHaveBeenLastCalledWith({
      'CommandCode-Session-Id': 'uuid-1',
      'X-Tenant': 'acme',
    });

    // Edit existing header and remove
    act(() => row.props.onPress());
    expect(byTestId('provider-header-name-input').props.value).toBe('CommandCode-Session-Id');
    await act(async () => {
      byTestId('provider-header-remove').props.onPress();
    });
    expect(setExtraHeaders).toHaveBeenLastCalledWith({});
  });

  it('returns null when read-only with no headers configured', () => {
    mockCanEdit = false;
    act(() => {
      renderer = create(<ProviderHeadersSection value={makeValue({ extraHeaders: {} })} />);
    });
    expect(renderer!.toJSON()).toBeNull();
  });

  it('renders read-only rows and hides values when revealsSecrets is false', () => {
    mockCanEdit = false;
    mockRevealsSecrets = false;
    act(() => {
      renderer = create(
        <ProviderHeadersSection
          value={makeValue({
            extraHeaders: { 'CommandCode-Session-Id': 'secret-uuid' },
          })}
        />,
      );
    });

    const row = byTestId('provider-header-row-CommandCode-Session-Id');
    expect(row.props.onPress).toBeUndefined();
    expect(row.props.showChevron).toBe(false);
    expect(row.props.description.props.format).toBeUndefined();
    expect(row.props.description.props.children).toBe('enterprise.managed.hidden');
    expect(renderer!.root.findAllByProps({ testID: 'provider-header-add' })).toHaveLength(0);
    expect(renderer!.root.findAllByType('BottomSheet' as never)).toHaveLength(0);
  });
});
