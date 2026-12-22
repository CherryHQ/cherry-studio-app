export type BrowserControl = 'agent' | 'waiting' | 'user' | 'paused';
export type BrowserStep =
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
  remembered: boolean;
  history: readonly BrowserStep[];
}>;

/** The UI can take over a running page, but cannot run a model command or read its contents. */
export interface BrowserModule {
  activity(sessionId: string): BrowserActivity | null;
  subscribe(listener: () => void): () => void;
  control(
    sessionId: string,
    turnId: string,
    action: 'pause' | 'take' | 'resume' | 'stop' | 'forget',
  ): Promise<void>;
}
