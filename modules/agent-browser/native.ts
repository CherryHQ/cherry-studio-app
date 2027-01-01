import { requireOptionalNativeModule } from 'expo';

export const AGENT_BROWSER_MODULE_NAME = 'AgentBrowser';

export const AGENT_BROWSER_ERROR_CODES = {
  MULTI_PROFILE_UNSUPPORTED: 'ERR_BROWSER_MULTI_PROFILE_UNSUPPORTED',
  ACTIVITY_UNAVAILABLE: 'ERR_BROWSER_ACTIVITY_UNAVAILABLE',
  WEBVIEW_UNAVAILABLE: 'ERR_BROWSER_WEBVIEW_UNAVAILABLE',
  PROFILE_INIT_FAILED: 'ERR_BROWSER_PROFILE_INIT_FAILED',
  INVALID_REQUEST: 'ERR_BROWSER_INVALID_REQUEST',
} as const;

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
