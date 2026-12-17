import type {
  RealtimeAudioLevels,
  RealtimeVoiceCall,
  RealtimeVoiceTurn,
} from '@/shared/contracts/voice';

export function createRealtimeVoiceStore() {
  let call: RealtimeVoiceCall | null = null;
  let levels: RealtimeAudioLevels = { input: 0, output: 0 };
  const listeners = new Set<() => void>();
  const levelListeners = new Set<(levels: RealtimeAudioLevels) => void>();

  function replace(next: RealtimeVoiceCall | null) {
    call = next;
    for (const listener of listeners) listener();
  }

  function update(patch: Partial<RealtimeVoiceCall>) {
    if (
      call &&
      Object.entries(patch).some(([key, value]) => call?.[key as keyof typeof call] !== value)
    )
      replace({ ...call, ...patch });
  }

  function setLevels(patch: Partial<RealtimeAudioLevels>) {
    const next = { ...levels, ...patch };
    if (next.input === levels.input && next.output === levels.output) return;
    levels = next;
    for (const listener of levelListeners) listener(levels);
  }

  function updateTranscript(
    role: RealtimeVoiceTurn['role'],
    text: string,
    final: boolean,
    key?: string,
  ) {
    if (!call || !text.trim()) return;
    const existing = key
      ? call.transcript.find((line) => line.id === key)
      : call.transcript.findLast((line) => line.isDraft && line.role === role);
    const line = {
      id: existing?.id ?? key ?? globalThis.crypto.randomUUID(),
      role,
      text,
      isDraft: !final,
    };
    if (existing?.text === text && existing.isDraft === line.isDraft) return;
    update({
      transcript: existing
        ? call.transcript.map((item) => (item === existing ? line : item))
        : [...call.transcript, line],
    });
  }

  function settleTranscript(
    role?: RealtimeVoiceTurn['role'],
    options?: { heardText?: string; interrupted?: boolean },
  ) {
    if (!call?.transcript.some((line) => line.isDraft && (!role || line.role === role))) return;
    update({
      transcript: call.transcript.flatMap((line) => {
        if (!line.isDraft || (role && line.role !== role)) return [line];
        const text = line.role === 'assistant' ? (options?.heardText ?? line.text) : line.text;
        return text.trim()
          ? [
              {
                ...line,
                text,
                isDraft: false,
                ...(line.role === 'assistant' && options?.interrupted ? { interrupted: true } : {}),
              },
            ]
          : [];
      }),
    });
  }

  return {
    replace,
    update,
    setLevels,
    updateTranscript,
    settleTranscript,
    getCall: () => call,
    getLevels: () => levels,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeLevels(listener: (levels: RealtimeAudioLevels) => void) {
      levelListeners.add(listener);
      return () => {
        levelListeners.delete(listener);
      };
    },
  };
}
