export type BrowserControl = 'agent' | 'waiting' | 'user' | 'paused';
/** Vertical bounds of the view shared at handback, relative to the web surface height. */
export type BrowserViewport = Readonly<{ top: number; bottom: number }>;
export type BrowserStep =
  | 'login'
  | 'answering'
  | 'open'
  | 'read'
  | 'click'
  | 'fill'
  | 'scroll'
  | 'back'
  | 'switch'
  | 'handover'
  | 'capture';

export type BrowserActivity = Readonly<{
  turnId: string;
  control: BrowserControl;
  step: BrowserStep;
  site: string;
  tabId: string;
  tabIds: readonly string[];
  history: readonly BrowserStep[];
}>;

/** The UI can take over a running page, but cannot run a model command or read its contents. */
export interface BrowserModule {
  activity(sessionId: string): BrowserActivity | null;
  clearData(): Promise<'busy' | 'cleared'>;
  subscribe(listener: () => void): () => void;
  control(
    sessionId: string,
    turnId: string,
    action: 'pause' | 'take' | 'resume' | 'stop',
    viewport?: BrowserViewport,
  ): Promise<void>;
}
