import { requireOptionalNativeModule, requireNativeView } from 'expo';
import type { ViewProps } from 'react-native';

type Props = { tabId: string };
const Surface = requireOptionalNativeModule('AgentBrowser')
  ? requireNativeView<Props & ViewProps>('AgentBrowser')
  : null;

export function BrowserSurface({ tabId }: Props) {
  if (!Surface) return null;
  return <Surface tabId={tabId} style={{ flex: 1 }} />;
}
