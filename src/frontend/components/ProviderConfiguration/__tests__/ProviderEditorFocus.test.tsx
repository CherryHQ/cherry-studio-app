import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProviderApiKeySheet } from '../components/ProviderApiKeySheet';
import { ProviderValueSheet } from '../components/ProviderValueSheet';

jest.mock('@/frontend/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
jest.mock('@cherrystudio/ui/components', () => {
  const { TextInput, View } = jest.requireActual('react-native');
  const { Fragment } = jest.requireActual('react');
  return {
    BottomSheet: View,
    Button: () => null,
    Input: TextInput,
    SheetContent: { Fields: Fragment },
    TextField: Object.assign(({ children }: React.PropsWithChildren) => children, {
      Description: () => null,
      Error: () => null,
      Label: () => null,
    }),
  };
});

describe('retained provider editors', () => {
  let renderer: ReactTestRenderer;
  afterEach(() => act(() => renderer.unmount()));

  it('requests focus again for a reopened value sheet without replacing the input', () => {
    const sheet = (open: boolean) => (
      <ProviderValueSheet
        label="Address"
        onChangeText={jest.fn()}
        onClose={jest.fn()}
        onSubmit={jest.fn()}
        open={open}
        testID="address"
        title="Address"
        value="draft"
      />
    );
    act(() => {
      renderer = create(sheet(true));
    });
    const field = renderer.root.findByProps({ testID: 'address-input' });
    expect(field.props.autoFocus).toBe(true);
    act(() => renderer.update(sheet(false)));
    expect(field.props.autoFocus).toBe(false);
    act(() => renderer.update(sheet(true)));
    expect(field.props.autoFocus).toBe(true);
    expect(field.props.value).toBe('draft');
  });

  it('only requests focus for a visible, new key', () => {
    const sheet = (open: boolean, isNew: boolean) => (
      <ProviderApiKeySheet
        disabled={false}
        error={undefined}
        onChange={jest.fn()}
        onClose={jest.fn()}
        onRemove={jest.fn()}
        onSubmit={jest.fn()}
        state={{
          draft: { id: 'local', isEnabled: true, key: '' },
          isKeyTouched: false,
          isNew,
          open,
        }}
      />
    );
    act(() => {
      renderer = create(sheet(true, true));
    });
    const field = renderer.root.findByProps({ testID: 'provider-api-key-input' });
    expect(field.props.autoFocus).toBe(true);
    act(() => renderer.update(sheet(false, true)));
    expect(field.props.autoFocus).toBe(false);
    act(() => renderer.update(sheet(true, false)));
    expect(field.props.autoFocus).toBe(false);
    act(() => renderer.update(sheet(false, false)));
    act(() => renderer.update(sheet(true, true)));
    expect(field.props.autoFocus).toBe(true);
  });
});
