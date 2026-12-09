import type { AudioChunk, AudioOutputSink } from '../../contracts/audio';
import type {
  RealtimeVoiceEvent,
  SttStreamSession,
  SttTranscriptEvent,
  TtsStreamAdapter,
} from '../../contracts/sessions';
import { createCascadeVoiceSession } from '../index';

function createFakeStt(): SttStreamSession & {
  emit(event: SttTranscriptEvent): void;
} {
  const listeners = new Set<(event: SttTranscriptEvent) => void>();
  return {
    async connect() {},
    sendPcm() {},
    commit() {},
    async close() {},
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(event) {
      for (const l of listeners) l(event);
    },
  };
}

describe('createCascadeVoiceSession', () => {
  it('runs a full turn, handles gentle backchannel vs real barge-in, and forwards cutNote', async () => {
    const stt = createFakeStt();
    let flushedCount = 0;
    const gains: number[] = [];
    let playedMs = 0;

    const audioSink: AudioOutputSink = {
      write(chunk: AudioChunk) {
        // 4800 bytes of 24kHz mono pcm16 = 100ms
        if (chunk.data.byteLength > 0) playedMs += 100;
      },
      flush() {
        flushedCount += 1;
      },
      setGain(gain) {
        gains.push(gain);
      },
      getPlayedDurationMs() {
        return playedMs;
      },
    };

    const tts: TtsStreamAdapter = {
      async *synthesizeStream({ text, signal }) {
        // Simulate short synthesis delay so barge-in can abort mid-turn.
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (signal?.aborted) return;
        // Emit 4800 bytes PCM16 (100ms at 24kHz)
        yield {
          data: new Uint8Array(4800),
          encoding: 'pcm16',
          sampleRate: 24000,
          pcmFormat: { sampleRate: 24000, channels: 1, bitDepth: 16 },
        };
        void text;
      },
    };

    const responderCalls: Array<{ text: string; cutNote?: string }> = [];
    const session = createCascadeVoiceSession({
      stt,
      tts,
      audioSink,
      voiceId: 'marin',
      splitter: { firstMinChars: 5, minChars: 10, maxChars: 100 },
      responder: {
        async *respond({ text, cutNote, signal }) {
          responderCalls.push({ text, cutNote });
          yield '第一句回复。';
          await new Promise((resolve) => setTimeout(resolve, 40));
          if (signal.aborted) return;
          yield '第二句回复。';
        },
      },
    });

    const events: RealtimeVoiceEvent[] = [];
    session.subscribe((event) => events.push(event));

    await session.connect();

    // Turn 1: user speaks, AI starts replying, user says backchannel "嗯", AI finishes without cancelling.
    stt.emit({ type: 'final', text: '帮我总结一下' });
    await new Promise((resolve) => setTimeout(resolve, 25));
    stt.emit({ type: 'partial', text: '嗯' });
    stt.emit({ type: 'final', text: '嗯' });
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(gains).toContain(0.15);
    expect(gains).toContain(1);
    expect(flushedCount).toBe(0);
    expect(events.some((e) => e.type === 'turn_complete')).toBe(true);

    // Turn 2: user asks new question, then interrupts mid-reply with substantive request.
    playedMs = 100;
    stt.emit({ type: 'final', text: '讲个长故事' });
    await new Promise((resolve) => setTimeout(resolve, 25));
    stt.emit({ type: 'partial', text: '等一下换个话题' });

    expect(flushedCount).toBe(1);
    expect(events.some((e) => e.type === 'barge_in' && e.stage === 'confirmed')).toBe(true);

    // Turn 3: next user utterance carries cutNote from interrupted turn.
    stt.emit({ type: 'final', text: '讲天气吧' });
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(responderCalls[2]?.text).toBe('讲天气吧');
    expect(responderCalls[2]?.cutNote).toContain('第一句回复');

    await session.close();
  });

  it('settles cleanly without hanging when responder throws', async () => {
    const stt = createFakeStt();
    const tts: TtsStreamAdapter = {
      async *synthesizeStream() {},
    };

    const session = createCascadeVoiceSession({
      stt,
      tts,
      voiceId: 'marin',
      responder: {
        respond() {
          return {
            [Symbol.asyncIterator]() {
              return {
                next: () => Promise.reject(new Error('upstream LLM down')),
              };
            },
          };
        },
      },
    });

    const events: RealtimeVoiceEvent[] = [];
    session.subscribe((event) => events.push(event));

    await session.connect();
    stt.emit({ type: 'final', text: '测试异常' });
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(
      events.some((e) => e.type === 'error' && e.error.message.includes('upstream LLM down')),
    ).toBe(true);
    expect(events.at(-1)).toEqual({ type: 'phase', phase: 'listening' });

    await session.close();
  });
});
