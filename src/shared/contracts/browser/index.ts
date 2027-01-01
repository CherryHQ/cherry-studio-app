export type BrowserControl = 'agent' | 'waiting' | 'user' | 'paused';
/** Vertical bounds of the view shared at handback, relative to the web surface height. */
export type BrowserViewport = Readonly<{ top: number; bottom: number }>;
export type BrowserStep =
  | 'login'
  | 'answering'
  | 'open'
  | 'read'
  | 'find'
  | 'wait'
  | 'click'
  | 'fill'
  | 'search'
  | 'scroll'
  | 'back'
  | 'switch'
  | 'handover'
  | 'capture';

export type BrowserActivity = Readonly<{
  turnId: string;
  /** The opening request describes the task even while the user changes tabs or signs in. */
  purpose?: string;
  control: BrowserControl;
  step: BrowserStep;
  site: string;
  tabId: string;
  tabIds: readonly string[];
}>;

/** The UI can take over a running page, but cannot run a model command or read its contents. */
export interface BrowserModule {
  activity(sessionId: string): BrowserActivity | null;
  clearData(): Promise<'busy' | 'cleared' | 'unavailable'>;
  subscribe(listener: () => void): () => void;
  control(
    sessionId: string,
    turnId: string,
    action: 'pause' | 'take' | 'resume' | 'stop',
    viewport?: BrowserViewport,
  ): Promise<void>;
}
