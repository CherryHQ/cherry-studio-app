export type BargeInState = 'idle' | 'ducking' | 'confirmed';

export type BargeInAction =
  | { readonly action: 'none' }
  | { readonly action: 'duck'; readonly gain: number }
  | { readonly action: 'resume'; readonly gain: number }
  | { readonly action: 'confirm' };

export interface BargeInArbiterOptions {
  /** Gain applied during stage-1 ducking. Default: 0.15. */
  readonly duckGain?: number;
  /** Sustained speech duration before confirming interruption regardless of words. Default: 1200ms. */
  readonly confirmMs?: number;
  /** Minimum non-backchannel character length to confirm early. Default: 4. */
  readonly substantiveMinChars?: number;
}

const STOP_WORDS = new Set([
  '停',
  '停下',
  '停一下',
  '等等',
  '等一下',
  '等会',
  '别说了',
  '先别说',
  '闭嘴',
  '暂停',
  'stop',
  'wait',
  'hold on',
  'pause',
  'quiet',
  'cancel',
]);

const BACKCHANNEL_WORDS = new Set([
  '嗯',
  '嗯嗯',
  '哦',
  '哦哦',
  '啊',
  '对',
  '对对',
  '好',
  '好的',
  '是',
  '是的',
  '行',
  '行行',
  'uh-huh',
  'uh huh',
  'mhm',
  'yeah',
  'yep',
  'yes',
  'ok',
  'okay',
  'right',
  'sure',
]);

function normalizeUtterance(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[，。！？、,.!?~～"“”'’()（）\s]+/g, ' ')
    .trim();
}

export function isStopCommand(text: string): boolean {
  const normalized = normalizeUtterance(text);
  if (!normalized) return false;
  if (STOP_WORDS.has(normalized)) return true;
  for (const word of STOP_WORDS) {
    if (normalized === word || normalized.startsWith(`${word} `)) {
      return true;
    }
  }
  return false;
}

export function isBackchannelOnly(text: string): boolean {
  const normalized = normalizeUtterance(text);
  if (!normalized) return true;
  if (BACKCHANNEL_WORDS.has(normalized)) return true;
  const compact = normalized.replace(/\s+/g, '');
  return BACKCHANNEL_WORDS.has(compact);
}

/**
 * Two-stage gentle barge-in state machine:
 * 1. Speech detected while AI speaks -> immediately duck audio (`duckGain`).
 * 2. Backchannel ("嗯", "好的", "ok") or transient noise -> resume smoothly (`gain: 1`).
 * 3. Stop command ("停", "wait"), substantive speech, or speech lasting >= `confirmMs` -> confirm interrupt.
 */
export class BargeInArbiter {
  private readonly duckGain: number;
  private readonly confirmMs: number;
  private readonly substantiveMinChars: number;
  private state: BargeInState = 'idle';
  private duckStartedAtMs = 0;

  constructor(options?: BargeInArbiterOptions) {
    this.duckGain = options?.duckGain ?? 0.15;
    this.confirmMs = options?.confirmMs ?? 1200;
    this.substantiveMinChars = options?.substantiveMinChars ?? 4;
  }

  getState(): BargeInState {
    return this.state;
  }

  reset(): void {
    this.state = 'idle';
    this.duckStartedAtMs = 0;
  }

  onSpeechStart(isAiSpeaking: boolean, nowMs: number): BargeInAction {
    if (!isAiSpeaking || this.state !== 'idle') {
      return { action: 'none' };
    }
    this.state = 'ducking';
    this.duckStartedAtMs = nowMs;
    return { action: 'duck', gain: this.duckGain };
  }

  tick(nowMs: number): BargeInAction {
    if (this.state !== 'ducking') return { action: 'none' };
    if (nowMs - this.duckStartedAtMs >= this.confirmMs) {
      this.state = 'confirmed';
      return { action: 'confirm' };
    }
    return { action: 'none' };
  }

  onTranscriptUpdate(text: string, isFinal: boolean, nowMs: number): BargeInAction {
    if (this.state !== 'ducking') return { action: 'none' };

    if (isStopCommand(text)) {
      this.state = 'confirmed';
      return { action: 'confirm' };
    }

    const normalized = normalizeUtterance(text);
    const elapsed = nowMs - this.duckStartedAtMs;

    if (isFinal && isBackchannelOnly(normalized) && elapsed < this.confirmMs) {
      this.state = 'idle';
      this.duckStartedAtMs = 0;
      return { action: 'resume', gain: 1 };
    }

    const compactLen = normalized.replace(/\s+/g, '').length;
    if (
      (!isBackchannelOnly(normalized) && compactLen >= this.substantiveMinChars) ||
      elapsed >= this.confirmMs
    ) {
      this.state = 'confirmed';
      return { action: 'confirm' };
    }

    return { action: 'none' };
  }

  onSpeechEnd(transcript: string, nowMs: number): BargeInAction {
    if (this.state !== 'ducking') return { action: 'none' };
    if (isStopCommand(transcript)) {
      this.state = 'confirmed';
      return { action: 'confirm' };
    }
    const elapsed = nowMs - this.duckStartedAtMs;
    if (isBackchannelOnly(transcript) && elapsed < this.confirmMs) {
      this.state = 'idle';
      this.duckStartedAtMs = 0;
      return { action: 'resume', gain: 1 };
    }
    this.state = 'confirmed';
    return { action: 'confirm' };
  }
}
