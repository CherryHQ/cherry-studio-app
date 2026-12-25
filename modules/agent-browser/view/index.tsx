import { requireNativeView } from 'expo';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';

import { AGENT_BROWSER_MODULE_NAME, getBrowserDriver } from '../native';

type Props = {
  tabId: string;
  onHostChange?: (event: NativeSyntheticEvent<{ host: string }>) => void;
};
const Surface = getBrowserDriver()
  ? requireNativeView<Props & ViewProps>(AGENT_BROWSER_MODULE_NAME)
  : null;

export function BrowserSurface(props: Props) {
  if (!Surface) return null;
  return <Surface {...props} style={{ flex: 1 }} />;
}
