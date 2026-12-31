import type { ComponentType, ReactNode } from 'react';

import type { PluginCatalogEntry } from '@/shared/data/types/plugin';

export type PluginConnectionTask = {
  signal: AbortSignal;
  check(): Promise<void>;
  connected(): void;
};

export type PluginConnectLayoutProps = {
  entry: PluginCatalogEntry;
  children: ReactNode;
  footer: ReactNode;
  testID: string;
};
export type PluginConnectProps = {
  entry: PluginCatalogEntry;
  task?: PluginConnectionTask;
  layout: ComponentType<PluginConnectLayoutProps>;
};
