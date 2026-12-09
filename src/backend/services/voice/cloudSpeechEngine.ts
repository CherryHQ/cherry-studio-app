import {
  createElevenLabsTtsAdapter,
  createMiniMaxTtsAdapter,
  createOpenAiTtsAdapter,
  createVolcengineTtsAdapter,
} from '@cherrystudio/voice-runtime/adapters';
import { createSentenceSplitter } from '@cherrystudio/voice-runtime/cascade';
import { getVoiceVendor } from '@cherrystudio/voice-runtime/catalog';
import type {
  AudioChunk,
  TtsStreamAdapter,
  VoiceCredential,
} from '@cherrystudio/voice-runtime/contracts';
import { discoverVoiceVoices } from '@cherrystudio/voice-runtime/discovery';

import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import { VoiceError, type VoiceStreamingTtsVendor } from '@/shared/contracts/voice';

import { voiceAudioSession } from './audioSession';
import type { SpeechEngine } from './engines';
import { createNativePcmAudioSink, isNativeDuplexAudioAvailable } from './nativeDuplexAudio';
import { createSpeechPauseGate } from './speechPauseGate';
import { splitSpeechText } from './speechText';
import { toVoiceError, voiceAccountResolver, voiceFetch } from './voiceAccountResolver';

export const cloudSpeechVendors = [
  'openai',
  'minimax',
  'volcengine',
  'elevenlabs',
  'openai-compatible',
] as const satisfies readonly VoiceStreamingTtsVendor[];

export function createCloudTtsAdapter(
  vendorId: VoiceStreamingTtsVendor,
  credential: VoiceCredential,
): TtsStreamAdapter {
  const deps = { fetch: voiceFetch };
  switch (vendorId) {
    case 'openai':
    case 'openai-compatible':
      return createOpenAiTtsAdapter(credential, deps, vendorId);
    case 'minimax':
      return createMiniMaxTtsAdapter(credential, deps);
    case 'volcengine':
      return createVolcengineTtsAdapter(credential, deps);
    case 'elevenlabs':
      return createElevenLabsTtsAdapter(credential, deps);
  }
}

export function defaultCloudVoice(vendorId: VoiceStreamingTtsVendor, modelId?: string): string {
  const vendor = getVoiceVendor(vendorId);
  const model = vendor.builtinModels.find((entry) => entry.id === modelId);
  return (
    model?.defaultVoiceId ??
    vendor.builtinModels.find((entry) => entry.capabilities.includes('tts-stream'))
      ?.defaultVoiceId ??
    vendor.builtinVoices[0]!.id
  );
}

export function createCloudSpeechEngine(
  vendorId: VoiceStreamingTtsVendor,
  selection: () => { model?: string; voiceId?: string },
): SpeechEngine {
  return {
    async status(signal) {
      if (!isNativeDuplexAudioAvailable()) return 'unsupported';
      return (await voiceAccountResolver.isVoiceConfigured(vendorId, signal))
        ? 'ready'
        : 'needs-service';
    },
    async listVoices(_language, signal) {
      const credential = await voiceAccountResolver.requireVoiceCredential(vendorId, signal);
      return discoverVoiceVoices({ vendorId, credential, signal }, { fetch: voiceFetch });
    },
    async speak({ text, voiceId, backgroundPlayback, playback, signal }) {
      const splitter = createSentenceSplitter();
      const sentences = [...splitter.push(text), ...splitter.flush()].flatMap((sentence) =>
        sentence.length > 400 ? splitSpeechText(sentence, 400) : [sentence],
      );
      if (!sentences.length) return;
      const credential = await voiceAccountResolver.requireVoiceCredential(vendorId, signal);
      const adapter = createCloudTtsAdapter(vendorId, credential);
      const selected = selection();
      const voice = (voiceId ?? selected.voiceId) || defaultCloudVoice(vendorId, selected.model);
      const release = await voiceAudioSession.acquire('speech');
      const controller = new AbortController();
      const work = linkAbortSignals([signal, controller.signal]);
      const pauseGate = createSpeechPauseGate(work.signal);
      let sink: Awaited<ReturnType<typeof createNativePcmAudioSink>> | undefined;
      let cleanupFailure: PromiseRejectedResult | undefined;
      let phase: 'preparing' | 'playing' = 'preparing';
      const streams = new Set<AsyncIterator<AudioChunk>>();
      const waitIfPaused = async () => {
        while (pauseGate.isPaused()) await pauseGate.waitIfPaused();
        work.signal.throwIfAborted();
      };
      function prefetch(sentence: string) {
        const chunks = adapter.synthesizeStream({
          text: sentence,
          voiceId: voice,
          model: selected.model,
          signal: work.signal,
          format: 'pcm16',
          sampleRate: 24000,
        });
        const stream = chunks[Symbol.asyncIterator]();
        streams.add(stream);
        // Observe speculative errors immediately, then deliver them when this sentence is consumed.
        const first = stream.next().then(
          (value) => ({ value }) as const,
          (error: unknown) => ({ error }) as const,
        );
        return { stream, first };
      }
      try {
        await voiceAudioSession.playback(backgroundPlayback);
        sink = await createNativePcmAudioSink({ sampleRate: 24000, signal: work.signal });
        const output = sink;
        playback?.onControls({
          pause() {
            if (pauseGate.pause()) output.setGain?.(0);
          },
          resume() {
            if (pauseGate.resume()) output.setGain?.(1);
            return phase;
          },
        });
        playback?.onPhase(phase);
        playback?.onProgress({ completedChunks: 0, totalChunks: sentences.length });
        let next = prefetch(sentences[0]!);
        for (const [index] of sentences.entries()) {
          await waitIfPaused();
          const { stream, first } = next;
          const result = await raceAbort(first, work.signal);
          if ('error' in result) throw result.error;
          if (result.value.done)
            throw new VoiceError('failed', 'The voice service returned no audio.');
          const upcoming = sentences[index + 1];
          if (upcoming) next = prefetch(upcoming);
          phase = 'playing';
          playback?.onPhase(phase);
          let item: IteratorResult<AudioChunk> = result.value;
          while (!item.done) {
            await waitIfPaused();
            await output.write(item.value);
            item = await raceAbort(stream.next(), work.signal);
          }
          streams.delete(stream);
          await output.finish?.();
          await waitIfPaused();
          playback?.onProgress({ completedChunks: index + 1, totalChunks: sentences.length });
        }
      } catch (error) {
        signal.throwIfAborted();
        throw toVoiceError(error, 'Cloud speech playback failed.');
      } finally {
        controller.abort();
        work.dispose();
        pauseGate.release();
        playback?.onControls(null);
        try {
          const cleanup = await Promise.allSettled([
            sink?.dispose(),
            ...Array.from(streams, (stream) => stream.return?.()),
          ]);
          cleanupFailure = cleanup.find((result) => result.status === 'rejected');
        } finally {
          await release();
        }
      }
      if (cleanupFailure && !signal.aborted)
        throw toVoiceError(cleanupFailure.reason, 'Cloud speech playback could not be released.');
    },
  };
}
