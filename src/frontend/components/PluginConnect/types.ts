import type { ReactNode } from 'react';

import type { PluginCatalogEntry } from '@/shared/data/types/plugin';

export type PluginConnectionTask = {
  signal: AbortSignal;
  check(): Promise<void>;
  connected(): void;
};

export type PluginConnectLayoutProps = {
  entry: PluginCatalogEntry;
  children: ReactNode;
  action: {
    label: string;
    onPress?: () => void;
    disabled?: boolean;
    loading?: boolean;
    testID?: string;
  } | null;
  alternatives: ReactNode;
  testID: string;
};

export type PluginConnectProps = {
  entry: PluginCatalogEntry;
  task?: PluginConnectionTask;
  renderLayout(props: PluginConnectLayoutProps): ReactNode;
};
