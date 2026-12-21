import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { CloudState } from '@/shared/contracts/cloud';

import { ModelPickerCherryAiEntry } from '../ModelPickerCherryAiEntry';

jest.mock('@test/cherry-ui/spinner', () =>
  jest.requireActual('@test/cherry-ui').forward('Spinner'),
);

jest.mock('react-native-svg', () => {
  const { View: MockView } = jest.requireActual('react-native');
  const { createElement } = jest.requireActual('react');
  const Svg = (props: Record<string, unknown>) =>
    createElement(MockView, { ...props, testID: 'picker-empty-tray' });
  return {
    __esModule: true,
    default: Svg,
    Ellipse: (props: Record<string, unknown>) => createElement(MockView, props),
    Line: (props: Record<string, unknown>) => createElement(MockView, props),
    Path: (props: Record<string, unknown>) => createElement(MockView, props),
  };
});

jest.mock('@cherrystudio/ui/components', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  const { createElement } = jest.requireActual('react');
  return {
    Picker: jest.requireActual('@cherrystudio/ui/components').Picker,
    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    Button: ({
      children,
      icon,
      ...props
    }: {
      children: ReactNode;
      icon?: ReactNode;
      loading?: boolean;
      onPress: () => void;
      testID?: string;
    }) => createElement('Button', props, icon, createElement(MockText, null, children)),
    Spinner: (props: Record<string, unknown>) =>
      createElement('Spinner', { ...props, testID: 'spinner' }),
  };
});

jest.mock('@cherrystudio/ui/utils', () => ({
  cn: (...names: unknown[]) => names.filter(Boolean).join(' '),
  useThemeColor: (names: string[]) => names,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

function makeCloudState(overrides: Partial<CloudState> = {}): CloudState {
  return {
    account: null,
    isRefreshing: false,
    models: [],
    phase: 'signed_out',
    plans: null,
    ...overrides,
  };
}

describe('ModelPickerCherryAiEntry', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test.each([
    ['guestCatalog error', makeCloudState({ guestCatalog: 'error', phase: 'signed_out' })],
    ['signed-in phase error', makeCloudState({ phase: 'error' })],
  ])('renders a monochrome dashed empty tray without text or retry for %s', (_label, state) => {
    act(() => {
      renderer = create(
        <ModelPickerCherryAiEntry onSignInAgain={jest.fn()} restoring={false} state={state} />,
      );
    });

    const container = renderer!.root
      .findByProps({ testID: 'model-picker-cherryai-error' })
      .findByType(View);
    expect(container.props.accessibilityLabel).toBe('chat.errorPart.reason.providerUnavailable');
    expect(container.props.className).toContain('border-dashed');
    expect(container.findAllByType(Text)).toHaveLength(0);
    expect(container.findByProps({ testID: 'picker-empty-tray' })).toBeDefined();
    expect(renderer!.root.findAllByProps({ testID: 'model-picker-cherryai-reauth' })).toHaveLength(
      0,
    );
  });

  test('renders empty tray with sign-in action when reauth is required', () => {
    const onSignInAgain = jest.fn();
    const state = makeCloudState({
      accountIssue: 'reauth_required',
      isRefreshing: true,
      phase: 'error',
    });

    act(() => {
      renderer = create(
        <ModelPickerCherryAiEntry onSignInAgain={onSignInAgain} restoring={false} state={state} />,
      );
    });

    const container = renderer!.root
      .findAllByProps({ testID: 'model-picker-cherryai-error' })
      .find((node) => node.type === View)!;
    expect(container.props.accessible).toBe(false);
    expect(
      container.findByProps({ accessibilityLabel: 'cloud.sessionExpired', accessible: true }),
    ).toBeDefined();
    expect(container.findByProps({ testID: 'picker-empty-tray' })).toBeDefined();
    expect(container.findAllByType(Text).map((node) => node.props.children)).toEqual([
      'account.login.reSignIn',
    ]);

    const signInButton = renderer!.root.findByProps({ testID: 'model-picker-cherryai-reauth' });
    act(() => signInButton.props.onPress());
    expect(onSignInAgain).toHaveBeenCalledTimes(1);
  });

  test('renders a monochrome empty tray when account is disabled', () => {
    const state = makeCloudState({
      accountIssue: 'account_disabled',
      phase: 'error',
    });

    act(() => {
      renderer = create(
        <ModelPickerCherryAiEntry onSignInAgain={jest.fn()} restoring={false} state={state} />,
      );
    });

    const container = renderer!.root
      .findByProps({ testID: 'model-picker-cherryai-error' })
      .findByType(View);
    expect(container.props.accessibilityLabel).toBe('cloud.accountDisabled');
    expect(container.findAllByType(Text)).toHaveLength(0);
    expect(container.findByProps({ testID: 'picker-empty-tray' })).toBeDefined();
  });

  test.each([
    ['restoring session', true, makeCloudState({ guestCatalog: 'ready', phase: 'signed_out' })],
    ['signed-in loading', false, makeCloudState({ phase: 'loading' })],
    [
      'guest catalog loading',
      false,
      makeCloudState({ guestCatalog: 'loading', phase: 'signed_out' }),
    ],
  ])('renders spinner and loading text when %s', (_label, restoring, state) => {
    act(() => {
      renderer = create(
        <ModelPickerCherryAiEntry onSignInAgain={jest.fn()} restoring={restoring} state={state} />,
      );
    });

    const loadingRow = renderer!.root.findByProps({ testID: 'model-picker-cherryai-loading' });
    expect(loadingRow.findAllByProps({ testID: 'spinner' })).toHaveLength(1);
    expect(loadingRow.findAllByType(Text).map((node) => node.props.children)).toEqual([
      'settings.provider.models.loading',
    ]);
  });

  test.each([
    ['signed-in ready', makeCloudState({ phase: 'ready' })],
    ['guest catalog ready', makeCloudState({ guestCatalog: 'ready', phase: 'signed_out' })],
  ])('renders a monochrome empty tray without text when %s', (_label, state) => {
    act(() => {
      renderer = create(
        <ModelPickerCherryAiEntry onSignInAgain={jest.fn()} restoring={false} state={state} />,
      );
    });

    const emptyRow = renderer!.root
      .findByProps({ testID: 'model-picker-cherryai-empty' })
      .findByType(View);
    expect(emptyRow.props.accessibilityLabel).toBe('modelPicker.empty');
    expect(emptyRow.findAllByType(Text)).toHaveLength(0);
    expect(emptyRow.findByProps({ testID: 'picker-empty-tray' })).toBeDefined();
    expect(renderer!.root.findAllByProps({ testID: 'spinner' })).toHaveLength(0);
  });

  test.each([
    ['guest catalog empty', makeCloudState({ guestCatalog: 'ready', phase: 'signed_out' })],
    ['guest catalog error', makeCloudState({ guestCatalog: 'error', phase: 'signed_out' })],
  ])(
    'renders subscribe action when signed out (%s) and onSubscribe is provided',
    (_label, state) => {
      const onSubscribe = jest.fn();
      act(() => {
        renderer = create(
          <ModelPickerCherryAiEntry
            onSignInAgain={jest.fn()}
            onSubscribe={onSubscribe}
            restoring={false}
            state={state}
          />,
        );
      });

      const subscribeButton = renderer!.root.findByProps({
        testID: 'model-picker-cherryai-subscribe',
      });
      act(() => subscribeButton.props.onPress());
      expect(onSubscribe).toHaveBeenCalledTimes(1);
    },
  );

  test('omits subscribe action when signed in even if onSubscribe is provided', () => {
    act(() => {
      renderer = create(
        <ModelPickerCherryAiEntry
          onSignInAgain={jest.fn()}
          onSubscribe={jest.fn()}
          restoring={false}
          state={makeCloudState({ phase: 'ready' })}
        />,
      );
    });

    expect(
      renderer!.root.findAllByProps({ testID: 'model-picker-cherryai-subscribe' }),
    ).toHaveLength(0);
  });
});
