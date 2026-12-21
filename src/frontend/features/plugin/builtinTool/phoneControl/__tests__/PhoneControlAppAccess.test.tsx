import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { PhoneControlAppInfo } from '@/shared/contracts/phoneControl';

import { PhoneControlAppAccess } from '../PhoneControlAppAccess';

const mockSave = jest.fn<Promise<void>, [string[]]>().mockResolvedValue(undefined);
jest.mock('@/frontend/data', () => ({
  usePreference: () => [['app.private'], mockSave],
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/components/InlineSearch', () => ({
  ...jest.requireActual('@/frontend/components/InlineSearch'),
  InlineSearch: 'Search',
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  PageContainer: 'Page',
  ContentStack: 'Stack',
  Inline: 'Inline',
}));
jest.mock('@cherrystudio/ui/components', () => ({
  BottomSheet: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? children : null,
  DirectoryList: ({
    data,
    renderItem,
  }: {
    data: PhoneControlAppInfo[];
    renderItem: (row: { item: PhoneControlAppInfo }) => React.ReactElement;
  }) => {
    const { Fragment } = jest.requireActual('react');
    return data.map((item) => <Fragment key={item.packageName}>{renderItem({ item })}</Fragment>);
  },
  Section: { Item: 'Item', SwitchItem: 'SwitchItem' },
  Spinner: 'Spinner',
  Typography: { Description: 'Description' },
  useToast: () => ({ toast: { show: jest.fn() } }),
}));

it('filters by name and package, keeping hidden blocked apps when changing a visible switch', async () => {
  const listInstalledApps = async () => [
    { label: 'Notes', packageName: 'app.private' },
    { label: 'Mail', packageName: 'app.inbox' },
  ];
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<PhoneControlAppAccess listInstalledApps={listInstalledApps} />);
  });
  try {
    await act(async () => {
      const row = renderer.root.findByProps({ testID: 'phone-control-blocked-apps' });
      expect(row.props.accessibilityValue).toEqual({ text: 'phoneControl.appAccess.count' });
      row.props.onPress();
    });
    const filter = (query: string) => {
      act(() => renderer.root.findByProps({ layout: 'embedded' }).props.onChangeText(query));
    };
    filter('Notes');
    const notes = renderer.root.findByProps({ description: 'app.private' });
    expect(notes.props.accessibilityLabel).toContain('app.private');
    expect(notes.props.value).toBe(true);

    filter('inbox');
    expect(renderer.root.findAllByProps({ description: 'app.private' })).toHaveLength(0);
    const mail = renderer.root.findByProps({ description: 'app.inbox' });
    expect(mail.props.value).toBe(false);
    await act(async () => mail.props.onValueChange(true));
    expect(mockSave).toHaveBeenLastCalledWith(['app.private', 'app.inbox']);

    filter('unknown');
    expect(
      renderer.root.findByProps({ children: 'phoneControl.appAccess.noMatches' }),
    ).toBeDefined();
  } finally {
    act(() => renderer.unmount());
  }
});
