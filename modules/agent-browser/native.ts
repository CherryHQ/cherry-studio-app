import { requireOptionalNativeModule } from 'expo';

export const AGENT_BROWSER_MODULE_NAME = 'AgentBrowser';

export interface BrowserDriver {
  open(id: string, url: string, profile: string): Promise<void>;
  manual(id: string, enabled: boolean): Promise<void>;
  evaluate(id: string, script: string): Promise<string>;
  capture(id: string): Promise<string>;
  close(id: string): Promise<void>;
  clearData(profile: string): Promise<void>;
}

export function getBrowserDriver() {
  return requireOptionalNativeModule<BrowserDriver>(AGENT_BROWSER_MODULE_NAME);
}
