import { requireOptionalNativeModule } from 'expo';

export type DiscoveryEvent =
  | { type: 'network' }
  | { type: 'unavailable' }
  | { type: 'remove'; id: string }
  | { type: 'service'; id: string; txt: Record<string, string>; hosts: string[]; port: number };

export type DiscoveryModule = {
  addListener(
    event: 'change',
    listener: (event: DiscoveryEvent & { generation: number }) => void,
  ): { remove(): void };
  start(generation: number): void;
  setBrowsing(value: boolean): void;
  stop(): void;
};

export function getRemoteDiscovery() {
  return requireOptionalNativeModule<DiscoveryModule>('RemoteDiscovery');
}
