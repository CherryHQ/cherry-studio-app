import type { AudioOutputSink } from '../contracts/audio';
import { isAbortError, VoiceRuntimeError } from '../contracts/errors';
import type {
  RealtimeVoiceEvent,
  RealtimeVoiceSession,
  SttStreamSession,
  SttTranscriptEvent,
  TtsStreamAdapter,
  VoiceCallPhase,
} from '../contracts/sessions';
import { BargeInArbiter, type BargeInArbiterOptions } from './bargeInArbiter';
import { HeardTextTracker } from './heardTextTracker';
import { createSentenceSplitter, type SentenceSplitterOptions } from './sentenceSplitter';

export interface CascadeChatInput {
  readonly text: string;
  readonly cutNote?: string;
  readonly signal: AbortSignal;
}

export interface CascadeChatResponder {
  respond(input: CascadeChatInput): AsyncIterable<string>;
}

export interface CascadeVoiceSessionOptions {
  readonly stt: SttStreamSession;
  readonly tts: TtsStreamAdapter;
  readonly responder: CascadeChatResponder;
  readonly voiceId: string;
  readonly ttsModel?: string;
  readonly audioSink?: AudioOutputSink;
  readonly bargeIn?: BargeInArbiterOptions;
  readonly splitter?: SentenceSplitterOptions;
  readonly now?: () => number;
}

/**
 * Full-duplex cascaded voice session:
 * Streaming STT -> arbitrary Chat/Agent responder -> low-TTFA sentence splitter -> streaming TTS,
 * coordinated with two-stage gentle barge-in and interrupted heard-text tracking.
 */
export function createCascadeVoiceSession(
  options: CascadeVoiceSessionOptions,
): RealtimeVoiceSession {
  const now = options.now ?? (() => Date.now());
  const listeners = new Set<(event: RealtimeVoiceEvent) => void>();
  const arbiter = new BargeInArbiter(options.bargeIn);
  const tracker = new HeardTextTracker();

  let phase: VoiceCallPhase = 'idle';
  let closed = false;
  let activeTurnController: AbortController | null = null;
  let cancelActiveTurn: (() => void) | null = null;
  let activeTurnGeneration = 0;
  let pendingCutNote: string | undefined;
  let unsubStt: (() => void) | null = null;

  const emit = (event: RealtimeVoiceEvent) => {
    for (const listener of listeners) listener(event);
  };

  const setPhase = (next: VoiceCallPhase) => {
    if (phase === next) return;
    phase = next;
    emit({ type: 'phase', phase: next });
  };

  const isAiBusy = () => phase === 'thinking' || phase === 'speaking';

  const confirmInterrupt = () => {
    if (!activeTurnController) return;
    const heardText = tracker.getHeardText(options.audioSink?.getPlayedDurationMs?.());
    pendingCutNote = tracker.formatCutNote(options.audioSink?.getPlayedDurationMs?.());
    activeTurnGeneration += 1;
    cancelActiveTurn?.();
    cancelActiveTurn = null;
    activeTurnController = null;
    arbiter.reset();
    options.audioSink?.setGain?.(1);
    void options.audioSink?.flush();
    emit({ type: 'barge_in', stage: 'confirmed', ...(heardText ? { heardText } : {}) });
    setPhase('interrupted');
  };

  const applyArbiterAction = (action: ReturnType<BargeInArbiter['onSpeechStart']>) => {
    if (action.action === 'duck') {
      options.audioSink?.setGain?.(action.gain);
      emit({ type: 'barge_in', stage: 'duck' });
    } else if (action.action === 'resume') {
      options.audioSink?.setGain?.(action.gain);
      emit({ type: 'barge_in', stage: 'resumed' });
    } else if (action.action === 'confirm') {
      confirmInterrupt();
    }
  };

  const runAssistantTurn = async (userText: string) => {
    const trimmed = userText.trim();
    if (!trimmed || closed) return;

    if (activeTurnController) {
      cancelActiveTurn?.();
    }
    const generation = ++activeTurnGeneration;
    const controller = new AbortController();
    let cancelledByCaller = false;
    activeTurnController = controller;
    cancelActiveTurn = () => {
      cancelledByCaller = true;
      controller.abort();
    };
    const cutNote = pendingCutNote;
    pendingCutNote = undefined;
    tracker.reset();
    arbiter.reset();
    options.audioSink?.setGain?.(1);
    setPhase('thinking');

    const splitter = createSentenceSplitter(options.splitter);
    let fullAssistantText = '';

    // Producer queue so TTS synthesizes sentence N+1 while sentence N plays.
    const sentenceQueue: string[] = [];
    let llmDone = false;
    let notifyQueue: (() => void) | null = null;
    const wakeQueue = () => {
      const fn = notifyQueue;
      notifyQueue = null;
      fn?.();
    };
    const waitForQueue = () =>
      new Promise<void>((resolve) => {
        notifyQueue = resolve;
      });

    const isCurrentTurn = () => !controller.signal.aborted && generation === activeTurnGeneration;

    const produceText = (async () => {
      try {
        for await (const delta of options.responder.respond({
          text: trimmed,
          ...(cutNote ? { cutNote } : {}),
          signal: controller.signal,
        })) {
          if (!isCurrentTurn()) break;
          if (!delta) continue;
          fullAssistantText += delta;
          emit({
            type: 'assistant_transcript',
            delta,
            fullText: fullAssistantText,
            final: false,
          });
          const sentences = splitter.push(delta);
          if (sentences.length > 0) {
            sentenceQueue.push(...sentences);
            wakeQueue();
          }
        }
        if (isCurrentTurn()) {
          const remaining = splitter.flush();
          if (remaining.length > 0) {
            sentenceQueue.push(...remaining);
          }
        }
      } catch (err) {
        controller.abort(err);
        throw err;
      } finally {
        llmDone = true;
        wakeQueue();
      }
    })();

    const consumeTts = (async () => {
      try {
        while (isCurrentTurn()) {
          const nextSentence = sentenceQueue.shift();
          if (!nextSentence) {
            if (llmDone) break;
            await waitForQueue();
            continue;
          }
          const sentenceIndex = tracker.addSentence(nextSentence);
          let enteredSpeaking = false;
          for await (const chunk of options.tts.synthesizeStream({
            text: nextSentence,
            voiceId: options.voiceId,
            model: options.ttsModel,
            format: 'pcm16',
            sampleRate: 24000,
            signal: controller.signal,
          })) {
            if (!isCurrentTurn()) break;
            if (!enteredSpeaking) {
              enteredSpeaking = true;
              setPhase('speaking');
            }
            tracker.recordAudio(sentenceIndex, chunk);
            emit({ type: 'audio', chunk });
            await options.audioSink?.write(chunk);
          }
        }
        if (isCurrentTurn()) {
          await options.audioSink?.finish?.();
        }
      } catch (err) {
        controller.abort(err);
        throw err;
      }
    })();

    try {
      await Promise.all([produceText, consumeTts]);
      if (isCurrentTurn()) {
        emit({
          type: 'assistant_transcript',
          delta: '',
          fullText: fullAssistantText,
          final: true,
        });
        emit({ type: 'turn_complete' });
        setPhase('listening');
      }
    } catch (error) {
      if (cancelledByCaller || isAbortError(error)) {
        return;
      }
      emit({
        type: 'error',
        error:
          error instanceof VoiceRuntimeError
            ? error
            : new VoiceRuntimeError(
                'failed',
                error instanceof Error && error.message ? error.message : 'Cascade turn failed.',
                { cause: error },
              ),
      });
      setPhase('listening');
    } finally {
      if (activeTurnController === controller) {
        activeTurnController = null;
        cancelActiveTurn = null;
      }
    }
  };

  const handleSttEvent = (event: SttTranscriptEvent) => {
    if (closed) return;
    if (event.type === 'error') {
      emit({ type: 'error', error: event.error });
      return;
    }

    const currentMs = now();
    if (event.type === 'partial') {
      emit({ type: 'user_transcript', text: event.text, final: false });
      if (isAiBusy()) {
        if (arbiter.getState() === 'idle' && event.text.trim()) {
          applyArbiterAction(arbiter.onSpeechStart(true, currentMs));
        }
        if (arbiter.getState() === 'ducking') {
          applyArbiterAction(arbiter.onTranscriptUpdate(event.text, false, currentMs));
        }
      }
      return;
    }

    // Final transcript
    const finalText = event.text.trim();
    if (isAiBusy() && arbiter.getState() === 'ducking') {
      const action = arbiter.onSpeechEnd(finalText, currentMs);
      applyArbiterAction(action);
      if (action.action === 'resume') {
        // Backchannel only: do not hijack or spawn a new LLM turn.
        return;
      }
    }
    if (!finalText) return;
    emit({ type: 'user_transcript', text: finalText, final: true });
    void runAssistantTurn(finalText);
  };

  return {
    async connect(signal?: AbortSignal) {
      closed = false;
      setPhase('connecting');
      unsubStt?.();
      unsubStt = options.stt.subscribe(handleSttEvent);
      await options.stt.connect(signal);
      setPhase('listening');
    },
    sendAudio(pcm16: Uint8Array) {
      if (closed) return;
      if (isAiBusy() && arbiter.getState() === 'ducking') {
        applyArbiterAction(arbiter.tick(now()));
      }
      options.stt.sendPcm(pcm16);
    },
    sendText(text: string) {
      if (closed) return;
      const trimmed = text.trim();
      if (!trimmed) return;
      if (isAiBusy()) {
        confirmInterrupt();
      }
      emit({ type: 'user_transcript', text: trimmed, final: true });
      void runAssistantTurn(trimmed);
    },
    interrupt() {
      if (closed) return;
      if (activeTurnController) {
        confirmInterrupt();
      } else if (arbiter.getState() === 'ducking') {
        arbiter.reset();
        options.audioSink?.setGain?.(1);
        void options.audioSink?.flush();
      }
    },
    submitToolResult() {
      // Cascade responders execute tools directly inside their own Agent loop.
    },
    async close() {
      closed = true;
      activeTurnGeneration += 1;
      cancelActiveTurn?.();
      cancelActiveTurn = null;
      activeTurnController = null;
      arbiter.reset();
      unsubStt?.();
      unsubStt = null;
      await options.audioSink?.flush();
      await options.stt.close();
      setPhase('closed');
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
