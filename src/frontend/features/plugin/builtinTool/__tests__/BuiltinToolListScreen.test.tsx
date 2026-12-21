import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PluginRow } from '../../components/PluginRow';
import { BuiltinToolListScreen } from '../BuiltinToolListScreen';

const mockAvailable = jest.fn();
const mockPhone = jest.fn(() => ({ state: { lastSelfCheck: null }, runSelfCheck: jest.fn() }));
const mockPush = jest.fn();

jest.mock('../../../../../../modules/phone-control', () => ({
  isPhoneControlAvailable: () => mockAvailable(),
}));
jest.mock('@/frontend/hooks/phoneControl', () => ({ usePhoneControl: () => mockPhone() }));
jest.mock('../phoneControl/usePhoneControlSelfCheck', () => ({
  usePhoneControlSelfCheck: jest.fn(),
}));
jest.mock('@/frontend/data', () => ({
  usePreference: (key: string) => [key.startsWith('chat.') ? 'fetch' : false],
}));
jest.mock('@/frontend/appShell/header', () => ({ RouteHeader: 'Header' }));
jest.mock('@/frontend/appShell/navigationShell/state', () => ({
  useRootNavigationDockClearance: () => 40,
}));
jest.mock('@/frontend/components/PluginIcon', () => ({ PluginIcon: 'Icon' }));
jest.mock('../../components/PluginRow', () => ({ PluginRow: 'Row' }));
jest.mock('@cherrystudio/ui/layout', () => ({ ScrollPage: 'Page' }));
jest.mock('@cherrystudio/ui/components', () => ({ Section: 'Section' }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it.each([false, true])(
  'gates the phone entry and its subscription when available is %s',
  (available) => {
    jest.clearAllMocks();
    mockAvailable.mockReturnValue(available);
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<BuiltinToolListScreen />);
    });
    try {
      const rows = renderer.root.findAllByType(PluginRow);
      const paths = [
        '/tools/web-search',
        '/tools/fetch-urls',
        '/tools/document-parser',
        '/tools/ocr',
      ];
      if (available) {
        paths.push('/tools/phone-control');
        expect(mockPhone).toHaveBeenCalled();
        expect(rows.at(-1)?.props.status.label).toBe('phoneControl.readiness.off');
      } else {
        expect(mockPhone).not.toHaveBeenCalled();
      }
      for (const row of rows) row.props.onPress();
      expect(mockPush.mock.calls.map(([path]) => path)).toEqual(paths);
    } finally {
      act(() => renderer.unmount());
    }
  },
);
