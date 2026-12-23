import type { WebViewMessageEvent } from 'react-native-webview';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { getMiniAppBaseUrl, type MiniAppRuntimeDocument } from '@/shared/miniApp';

import { useMiniAppBridge } from '../useMiniAppBridge';

jest.mock('@cherrystudio/ui/components', () => ({
  useAlert: () => ({ alert: {} }),
  useToast: () => ({ toast: {} }),
}));
jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/data', () => ({ useBackendModule: jest.fn() }));
jest.mock('@/frontend/hooks/useCameraAccess', () => ({ useCameraAccess: jest.fn() }));

test('only the loaded MiniApp origin can request package assets', () => {
  const document: MiniAppRuntimeDocument = {
    appId: 'local.cherry.test',
    runtimeKey: 'package:data',
    version: '1.0.0',
    title: 'Test',
    html: '',
    readAsset: jest.fn(async (path: string) => ({
      path,
      mediaType: 'application/json',
      base64: 'e30=',
      size: 2,
    })),
  };
  let bridge!: ReturnType<typeof useMiniAppBridge>;
  let renderer!: ReactTestRenderer;
  function Probe() {
    bridge = useMiniAppBridge({ appId: document.appId, colorScheme: 'light', locale: 'en' });
    return null;
  }
  act(() => {
    renderer = create(<Probe />);
  });
  const data = JSON.stringify({
    type: 'cherry:asset',
    generation: bridge.generation,
    id: '1',
    path: './data.json',
  });
  function post(url?: string) {
    bridge.handleMessage({ nativeEvent: { data, url } } as WebViewMessageEvent, document);
  }
  post();
  post('');
  post('about:blank');
  post('data:text/html,hello');
  post(getMiniAppBaseUrl('other:data'));
  expect(document.readAsset).not.toHaveBeenCalled();
  post(getMiniAppBaseUrl(document.runtimeKey));
  expect(document.readAsset).toHaveBeenCalledTimes(1);
  expect(document.readAsset).toHaveBeenCalledWith('./data.json');
  act(() => renderer.unmount());
});
