import { requireOptionalNativeModule } from 'expo';

export interface BrowserDriver {
  open(id: string, url: string, profile: string, remember: boolean): Promise<void>;
  manual(id: string, enabled: boolean): Promise<void>;
  evaluate(id: string, script: string): Promise<string>;
  capture(id: string): Promise<string>;
  close(id: string): Promise<void>;
  forget(profile: string): Promise<void>;
}

export function getBrowserDriver() {
  return requireOptionalNativeModule<BrowserDriver>('AgentBrowser');
}
