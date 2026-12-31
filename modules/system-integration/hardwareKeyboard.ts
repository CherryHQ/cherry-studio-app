import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import type { SystemIntegrationNativeModule } from './types';

export function observeIPadHardwareKeyboard(onChange: (connected: boolean) => void) {
  if (Platform.OS !== 'ios' || !Platform.isPad) return;
  const native = requireOptionalNativeModule<SystemIntegrationNativeModule>('SystemIntegration');
  if (!native?.isHardwareKeyboardConnected) return;

  const refresh = () => onChange(native.isHardwareKeyboardConnected?.() ?? false);
  const subscription = native.addListener('onHardwareKeyboardChanged', refresh);
  refresh();
  return () => subscription.remove();
}
