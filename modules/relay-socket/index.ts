import { requireOptionalNativeModule } from 'expo';

type SocketEvent = {
  id: string;
  type: 'open' | 'message' | 'error' | 'close';
  data?: string;
  binary?: boolean;
  protocol?: string;
  upgradeStatus?: number;
};
export interface NativeRelaySocket {
  addListener(name: 'socket', listener: (event: SocketEvent) => void): { remove(): void };
  connect(id: string, url: string, protocols: readonly string[]): void;
  /** Resolves after the native send drains, not merely after enqueueing it. */
  send(id: string, data: string, binary: boolean): Promise<void>;
  received(id: string): void;
  close(id: string): void;
}

export function getRelaySocket() {
  return requireOptionalNativeModule<NativeRelaySocket>('RelaySocket');
}
