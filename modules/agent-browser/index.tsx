import { requireOptionalNativeModule, requireNativeView } from 'expo';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';

type Props = {
  tabId: string;
  onHostChange?: (event: NativeSyntheticEvent<{ host: string }>) => void;
};
const Surface = requireOptionalNativeModule('AgentBrowser')
  ? requireNativeView<Props & ViewProps>('AgentBrowser')
  : null;

export function BrowserSurface(props: Props) {
  if (!Surface) return null;
  return <Surface {...props} style={{ flex: 1 }} />;
}
