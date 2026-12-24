import {
  createContext,
  Fragment,
  type PropsWithChildren,
  type ReactNode,
  use,
  useId,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { StyleSheet, View } from 'react-native';

import { PortalAccessibilityBoundary } from './portal-accessibility';
import { PortalBackdropFrame } from './portal-backdrop-frame/portal-backdrop-frame';

export type PortalProps = {
  children: ReactNode;
  hostName?: string;
  name?: string;
};

export type PortalProviderProps = PropsWithChildren;

type PortalEntry = {
  key: string;
  node: ReactNode;
};

class PortalStore {
  private entries = new Map<string, ReactNode>();
  private snapshot: readonly PortalEntry[] = [];
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  upsert(key: string, node: ReactNode) {
    if (this.entries.get(key) === node) {
      return;
    }
    this.entries.set(key, node);
    this.emit();
  }

  remove(key: string) {
    if (!this.entries.delete(key)) {
      return;
    }
    this.emit();
  }

  private emit() {
    this.snapshot = Array.from(this.entries, ([key, node]) => ({ key, node }));
    for (const listener of this.listeners) {
      listener();
    }
  }
}

const PortalContext = createContext<PortalStore | null>(null);

function PortalHost({ store }: { store: PortalStore }) {
  const entries = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  if (entries.length === 0) {
    return null;
  }

  return (
    <View collapsable={false} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {entries.map((entry) => (
        <Fragment key={entry.key}>{entry.node}</Fragment>
      ))}
    </View>
  );
}

/** Root overlay host keeping portals outside Portal.AccessibilityBoundary while preserving React context. */
export function PortalProvider({ children }: PortalProviderProps) {
  const [store] = useState(() => new PortalStore());

  return (
    <PortalContext value={store}>
      <PortalBackdropFrame>{children}</PortalBackdropFrame>
      <PortalHost store={store} />
    </PortalContext>
  );
}

function PortalRoot({ children, hostName = 'root', name }: PortalProps) {
  const store = use(PortalContext);
  const generatedId = useId();
  const key = `${hostName}:${name ?? generatedId}:${generatedId}`;

  useLayoutEffect(() => {
    if (!store) {
      return;
    }
    store.upsert(key, children);
  }, [children, key, store]);

  useLayoutEffect(() => {
    if (!store) {
      return;
    }
    return () => {
      store.remove(key);
    };
  }, [key, store]);

  if (!store) {
    return <>{children}</>;
  }

  return null;
}

export const Portal = Object.assign(PortalRoot, {
  AccessibilityBoundary: PortalAccessibilityBoundary,
  Provider: PortalProvider,
});

export { OverlayNavigationProvider, useOverlayNavigation } from './overlay-navigation';
