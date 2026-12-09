import {
  createGeminiLiveSession,
  createOpenAiRealtimeSession,
  createVolcengineRealtimeSession,
} from '@cherrystudio/voice-runtime/adapters';
import {
  createCascadeVoiceSession,
  type CascadeChatResponder,
} from '@cherrystudio/voice-runtime/cascade';
import {
  VoiceRuntimeError,
  type RealtimeVoiceEvent,
  type RealtimeVoiceSession,
} from '@cherrystudio/voice-runtime/contracts';

import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import type { AgentProtocol } from '@/shared/contracts/agent';
import {
  VoiceError,
  type VoiceCallRoute,
  type VoiceCallSnapshot,
  type VoiceCallStartOptions,
  type VoiceModule,
} from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { AppLanguage } from '@/shared/utils/languages';

import {
  createAgentVoiceBridge,
  createVoiceDelegation,
  delegateToAgentTool,
} from './agentVoiceBridge';
import {
  createCloudSttSession,
  createVoicePcmDecoder,
  createVoiceSocket,
  requireCallMicrophone,
} from './cloudDictationEngine';
import { createCloudTtsAdapter, defaultCloudVoice } from './cloudSpeechEngine';
import type { SystemPromptQueue } from './microphoneAccess';
import {
  createNativeDuplexAudioSession,
  isNativeDuplexAudioAvailable,
  type NativeDuplexAudioSession,
} from './nativeDuplexAudio';
import { createOpenAiWebRtcSession } from './openAiWebRtcSession';
import { toVoiceError, voiceAccountResolver } from './voiceAccountResolver';

export type VoiceCallModule = Pick<
  VoiceModule,
  | 'startCall'
  | 'stopCall'
  | 'setCallMuted'
  | 'setCallRoute'
  | 'interruptCall'
  | 'sendCallText'
  | 'getCallSnapshot'
  | 'subscribeCall'
>;

type CallTransport = {
  session: RealtimeVoiceSession;
  setMuted(muted: boolean): Promise<void>;
  setRoute(route: VoiceCallRoute): Promise<void>;
  close(): Promise<void>;
};

type ActiveCall = {
  controller: AbortController;
  startup: Promise<void>;
  stopping?: Promise<void>;
  release?: () => void;
  transport?: CallTransport;
  settings: Promise<void>;
  userText: string;
};

const IDLE: VoiceCallSnapshot = Object.freeze({
  phase: 'idle',
  mode: null,
  vendorId: null,
  muted: false,
  route: 'speaker',
  level: 0,
  liveUserTranscript: '',
  liveAssistantTranscript: '',
  turns: Object.freeze([]),
  activeDelegation: null,
  errorCode: null,
});
const logger = loggerService.withContext('VoiceCallRuntime');

function encodeGeminiEvent(data: string) {
  if (data.startsWith('{"clientContent":')) {
    const { clientContent } = JSON.parse(data) as {
      clientContent: { turns: [{ parts: [{ text: string }] }] };
    };
    return JSON.stringify({ realtimeInput: { text: clientContent.turns[0].parts[0].text } });
  }
  if (data.startsWith('{"setup":')) {
    const event = JSON.parse(data) as {
      setup: { model: string; tools?: { functionDeclarations: { behavior?: string }[] }[] };
    };
    // Gemini 2.5 needs an explicit opt-in. New Live models use async tools by default.
    if (event.setup.model.startsWith('models/gemini-2.5-')) {
      for (const tool of event.setup.tools ?? []) {
        for (const declaration of tool.functionDeclarations) declaration.behavior = 'NON_BLOCKING';
      }
      return JSON.stringify(event);
    }
  }
  return data;
}

export function createVoiceCallRuntime({
  permissions,
  resolveAgent,
  acquireCall,
  onBackground,
  isBackgrounded,
  language,
}: {
  permissions: SystemPromptQueue;
  resolveAgent(): AgentProtocol;
  acquireCall(): Promise<() => void>;
  onBackground(listener: () => void): () => void;
  isBackgrounded(): boolean;
  language(): AppLanguage;
}): { module: VoiceCallModule; dispose(): Promise<void> } {
  const listeners = new Set<() => void>();
  let snapshot = IDLE;
  let current: ActiveCall | undefined;
  let disposed = false;

  function publish(patch: Partial<VoiceCallSnapshot>) {
    snapshot = Object.freeze({ ...snapshot, ...patch });
    for (const listener of listeners) listener();
  }

  function recordTurn(call: ActiveCall, interrupted = false, heardText?: string) {
    const patch = finishTurn(call, interrupted, heardText);
    if (patch) publish(patch);
  }

  function finishTurn(call: ActiveCall, interrupted: boolean, heardText?: string) {
    const { liveAssistantTranscript, turns } = snapshot;
    const assistantText = heardText ?? liveAssistantTranscript;
    if (!call.userText && !liveAssistantTranscript) return;
    const turn = Object.freeze({
      id: globalThis.crypto.randomUUID(),
      userText: call.userText,
      assistantText,
      ...(interrupted ? { interrupted: true as const } : {}),
    });
    call.userText = '';
    return {
      turns: Object.freeze([...turns, turn]),
      liveUserTranscript: '',
      liveAssistantTranscript: '',
    };
  }

  function end(call: ActiveCall, error?: VoiceError) {
    if (call.stopping) return call.stopping;
    call.stopping = (async () => {
      call.controller.abort();
      await call.startup.catch(() => undefined);
      await call.settings;
      try {
        await call.transport?.close();
      } finally {
        call.release?.();
        if (current === call) {
          current = undefined;
          publish({
            ...finishTurn(call, true),
            liveUserTranscript: '',
            liveAssistantTranscript: '',
            phase: error ? 'error' : 'closed',
            level: 0,
            activeDelegation: null,
            errorCode: error?.code ?? null,
          });
        }
      }
    })();
    return call.stopping;
  }

  function fail(call: ActiveCall, error: unknown) {
    void end(call, toVoiceError(error, 'Voice call failed.')).catch(() => {
      logger.warn('Voice call cleanup failed');
    });
  }

  function recoverWebRtc(call: ActiveCall, openSocket: () => Promise<CallTransport>) {
    const rtc = call.transport;
    if (!rtc || call.stopping) return;
    const settings = call.settings;
    call.transport = undefined;
    call.startup = Promise.resolve().then(async () => {
      await settings;
      await rtc.close();
      call.controller.signal.throwIfAborted();
      call.transport = await openSocket();
      call.controller.signal.throwIfAborted();
      publish({ phase: 'listening' });
    });
    logger.info('Reconnecting OpenAI Realtime over WebSocket');
    publish({ ...finishTurn(call, true), phase: 'connecting', level: 0, activeDelegation: null });
    void call.startup.catch((error) => {
      if (!call.stopping) fail(call, error);
    });
  }

  async function connectTransport(
    call: ActiveCall,
    options: VoiceCallStartOptions,
    session: RealtimeVoiceSession,
    audioIO: Pick<CallTransport, 'setMuted' | 'setRoute'> &
      Pick<NativeDuplexAudioSession, 'onLevel'>,
    nativeAudio?: NativeDuplexAudioSession,
    onTransportError = (error: unknown) => fail(call, error),
  ): Promise<CallTransport> {
    const { signal } = call.controller;
    const attempt = new AbortController();
    const linked = linkAbortSignals([signal, attempt.signal]);
    const timeout = setTimeout(
      () => attempt.abort(new VoiceRuntimeError('timeout', 'The voice connection timed out.')),
      12_000,
    );
    const ready = Promise.withResolvers<void>();
    void ready.promise.catch(() => undefined);
    const socketAudio = options.mode === 's2s' ? nativeAudio?.sink : undefined;
    const cleanups: (() => void)[] = [];
    let connected = false;
    let failed = false;
    let closing: Promise<void> | undefined;
    let playback = Promise.resolve();
    let playbackGeneration = 0;
    let audioPlaying = false;
    let suppressAudio = false;

    function report(error: unknown) {
      if (failed || linked.signal.aborted || closing) return;
      failed = true;
      if (connected) onTransportError(error);
      else attempt.abort(error);
    }
    function queueAudio(operation: () => void | Promise<void>) {
      const generation = playbackGeneration;
      playback = playback
        .then(async () => {
          if (generation === playbackGeneration && !linked.signal.aborted && !closing)
            await operation();
        })
        .catch(report);
    }

    function closeTransport() {
      closing ??= (async () => {
        attempt.abort();
        linked.dispose();
        for (const cleanup of cleanups.splice(0)) cleanup();
        try {
          await session.close();
        } finally {
          await nativeAudio?.stop();
        }
      })();
      return closing;
    }

    const target = options.mode === 's2s' ? options.delegation : undefined;
    const isOpenAi = options.mode === 's2s' && options.vendorId === 'openai';
    const toolResults: { callId: string; output: string }[] = [];
    let responding = false;
    function deliverToolResult() {
      if (isOpenAi && responding) return;
      const result = toolResults.shift();
      if (!result) return;
      responding = isOpenAi;
      session.submitToolResult(result.callId, result.output);
    }
    let responder: CascadeChatResponder | undefined;
    const delegate = target
      ? createVoiceDelegation(
          {
            respond: (input) =>
              (responder ??= createAgentVoiceBridge(resolveAgent(), target)).respond(input),
          },
          linked.signal,
          (activeDelegation) => publish({ activeDelegation }),
          (callId, output) => {
            toolResults.push({ callId, output });
            deliverToolResult();
          },
        )
      : undefined;

    function onEvent(event: RealtimeVoiceEvent) {
      if (failed || linked.signal.aborted || closing) return;
      switch (event.type) {
        case 'error':
          report(event.error);
          break;
        case 'phase': {
          const { phase } = event;
          if (phase === 'closed' || phase === 'error') {
            report(new VoiceRuntimeError('network', 'The voice connection ended.'));
          } else if (!connected) {
            if (phase === 'listening') ready.resolve();
          } else if (!(audioPlaying && phase === 'listening')) {
            if (phase === 'thinking' || phase === 'speaking') responding = true;
            if (phase === 'thinking') suppressAudio = false;
            if (!(suppressAudio && phase === 'speaking')) publish({ phase });
          }
          break;
        }
        case 'user_transcript':
          if (
            event.text &&
            suppressAudio &&
            options.mode === 's2s' &&
            options.vendorId === 'gemini'
          )
            suppressAudio = false;
          if (event.final) call.userText = event.text;
          publish({ liveUserTranscript: event.text });
          break;
        case 'assistant_transcript':
          if (!suppressAudio) publish({ liveAssistantTranscript: event.fullText });
          break;
        case 'audio':
          if (!socketAudio || suppressAudio) break;
          audioPlaying = true;
          queueAudio(() => socketAudio.write(event.chunk));
          break;
        case 'barge_in':
          if (event.stage === 'resumed') publish({ liveUserTranscript: call.userText });
          if (event.stage !== 'confirmed') break;
          if (socketAudio) {
            playbackGeneration++;
            audioPlaying = false;
            Promise.resolve(socketAudio.flush()).catch(report);
          }
          suppressAudio = true;
          if (
            snapshot.liveAssistantTranscript ||
            snapshot.phase === 'thinking' ||
            snapshot.phase === 'speaking'
          ) {
            recordTurn(
              call,
              true,
              event.heardText ?? (options.mode === 'cascade' ? '' : undefined),
            );
          }
          break;
        case 'turn_complete':
          responding = false;
          suppressAudio = false;
          recordTurn(call);
          if (audioPlaying)
            queueAudio(async () => {
              await socketAudio?.finish?.();
              audioPlaying = false;
              if (!signal.aborted && snapshot.phase === 'speaking') publish({ phase: 'listening' });
            });
          try {
            deliverToolResult();
          } catch (error) {
            report(error);
          }
          break;
        case 'tool_call':
          responding = true;
          try {
            delegate?.(event.call);
          } catch (error) {
            report(error);
          }
      }
    }

    try {
      cleanups.push(session.subscribe(onEvent));
      await raceAbort(session.connect(linked.signal), linked.signal);
      await raceAbort(ready.promise, linked.signal);
      signal.throwIfAborted();
      if (nativeAudio) {
        const decode = createVoicePcmDecoder(
          options.mode === 's2s' ? options.vendorId : options.stt.vendorId,
        );
        cleanups.push(
          nativeAudio.onPcm((pcm) => {
            if (snapshot.muted || signal.aborted) return;
            try {
              session.sendAudio(decode(pcm));
            } catch (error) {
              report(error);
            }
          }),
          nativeAudio.onEvent((event) => {
            if (signal.aborted) return;
            if (event.type === 'interrupted')
              report(new VoiceError('failed', 'The call audio was interrupted.'));
            if (event.type === 'route-changed' && event.route) publish({ route: event.route });
          }),
        );
      }
      await audioIO.setMuted(snapshot.muted);
      linked.signal.throwIfAborted();
      connected = true;
      cleanups.push(
        audioIO.onLevel((level) => {
          if (!linked.signal.aborted && !snapshot.muted && level !== snapshot.level)
            publish({ level });
        }),
      );
      return {
        session,
        setMuted: audioIO.setMuted,
        setRoute: audioIO.setRoute,
        close: closeTransport,
      };
    } catch (error) {
      await closeTransport();
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function open(call: ActiveCall, options: VoiceCallStartOptions) {
    const { signal } = call.controller;
    signal.throwIfAborted();
    await requireCallMicrophone(permissions, signal);
    signal.throwIfAborted();

    if (options.mode === 's2s') {
      const { vendorId, modelId, voiceId, instructions, delegation } = options;
      if (vendorId === 'volcengine' && delegation)
        throw new VoiceError(
          'unsupported',
          'Doubao Realtime does not expose Agent delegation tools.',
        );
      const credential = await voiceAccountResolver.requireVoiceCredential(vendorId, signal);
      const realtime = {
        credential,
        model: modelId,
        voiceId,
        instructions,
        tools: delegation ? [delegateToAgentTool] : undefined,
      };
      const deps = {
        createWebSocket: createVoiceSocket({
          encode: vendorId === 'gemini' ? encodeGeminiEvent : undefined,
        }),
      };
      switch (vendorId) {
        case 'openai': {
          const openSocket = () =>
            openNative(call, options, () => createOpenAiRealtimeSession(realtime, deps));
          if (snapshot.route !== 'bluetooth') {
            const rtc = createOpenAiWebRtcSession({
              ...realtime,
              route: snapshot.route,
              muted: snapshot.muted,
            });
            try {
              return await connectTransport(call, options, rtc, rtc, undefined, (error) => {
                if (
                  error instanceof VoiceRuntimeError &&
                  error.code === 'network' &&
                  call.transport
                ) {
                  recoverWebRtc(call, openSocket);
                } else {
                  fail(call, error);
                }
              });
            } catch {
              signal.throwIfAborted();
              logger.info('Falling back to OpenAI Realtime WebSocket');
            }
          }
          return openSocket();
        }
        case 'gemini':
          return openNative(call, options, () => createGeminiLiveSession(realtime, deps));
        case 'volcengine':
          return openNative(call, options, () => createVolcengineRealtimeSession(realtime, deps));
      }
    } else {
      const { stt, tts, agent } = options;
      const [sttCredential, ttsCredential] = await Promise.all([
        voiceAccountResolver.requireVoiceCredential(stt.vendorId, signal),
        voiceAccountResolver.requireVoiceCredential(tts.vendorId, signal),
      ]);
      const recognizer = createCloudSttSession(stt.vendorId, sttCredential, {
        model: stt.modelId,
        language: language(),
      });
      const synthesizer = createCloudTtsAdapter(tts.vendorId, ttsCredential);
      const responder = createAgentVoiceBridge(resolveAgent(), agent);
      return openNative(call, options, (audio) =>
        createCascadeVoiceSession({
          stt: recognizer,
          tts: synthesizer,
          responder,
          voiceId: tts.voiceId || defaultCloudVoice(tts.vendorId, tts.modelId),
          ttsModel: tts.modelId,
          audioSink: audio.sink,
        }),
      );
    }
  }

  async function openNative(
    call: ActiveCall,
    options: VoiceCallStartOptions,
    createSession: (audio: NativeDuplexAudioSession) => RealtimeVoiceSession,
  ) {
    if (!isNativeDuplexAudioAvailable())
      throw new VoiceError('unsupported', 'This client does not support full-duplex audio.');
    const audio = await createNativeDuplexAudioSession({
      playbackSampleRate: 24000,
      route: snapshot.route,
      signal: call.controller.signal,
    });
    let session: RealtimeVoiceSession;
    try {
      session = createSession(audio);
    } catch (error) {
      await audio.stop();
      throw error;
    }
    return connectTransport(call, options, session, audio, audio);
  }

  function updateSetting(
    patch: Pick<Partial<VoiceCallSnapshot>, 'muted' | 'route' | 'level'>,
    apply: (transport: CallTransport) => Promise<void>,
  ) {
    const call = current;
    if (!call || call.stopping) return Promise.resolve();
    const startup = call.startup;
    const setting = call.settings.then(async () => {
      await startup;
      if (call.controller.signal.aborted) return;
      if (call.transport) await apply(call.transport);
      if (!call.controller.signal.aborted) publish(patch);
    });
    call.settings = setting.catch(() => undefined);
    return setting;
  }

  const unsubscribeBackground = onBackground(() => {
    if (current) void end(current).catch(() => logger.warn('Background voice cleanup failed'));
  });

  return {
    module: {
      async startCall(options) {
        if (disposed || isBackgrounded())
          throw new VoiceError('failed', 'Voice calls require an active app.');
        if (current) throw new VoiceError('busy', 'A voice call is already running.');
        const reservation = acquireCall();
        const call: ActiveCall = {
          controller: new AbortController(),
          startup: Promise.resolve().then(async () => {
            call.release = await reservation;
            call.transport = await open(call, options);
            call.controller.signal.throwIfAborted();
            publish({ phase: 'listening' });
          }),
          settings: Promise.resolve(),
          userText: '',
        };
        current = call;
        publish({
          ...IDLE,
          phase: 'connecting',
          mode: options.mode,
          vendorId: options.mode === 's2s' ? options.vendorId : null,
          muted: options.muted ?? false,
          route: options.route ?? 'speaker',
        });
        try {
          await call.startup;
        } catch (error) {
          if (call.stopping) {
            await call.stopping;
            return;
          }
          const failure = toVoiceError(error, 'The voice call could not start.');
          await end(call, failure);
          throw failure;
        }
      },
      stopCall: () => (current ? end(current) : Promise.resolve()),
      setCallMuted: (muted) =>
        updateSetting({ muted, ...(muted ? { level: 0 } : {}) }, (transport) =>
          transport.setMuted(muted),
        ),
      setCallRoute: (route: VoiceCallRoute) =>
        updateSetting({ route }, (transport) => transport.setRoute(route)),
      interruptCall() {
        if (!current?.transport || current.stopping) return;
        if (snapshot.phase !== 'speaking' && snapshot.phase !== 'thinking') return;
        try {
          current.transport.session.interrupt();
        } catch (error) {
          fail(current, error);
        }
      },
      sendCallText(text) {
        const input = text.trim();
        if (!input || !current?.transport || current.stopping) return;
        try {
          const isS2s = snapshot.mode === 's2s';
          if (isS2s) {
            if (snapshot.phase === 'speaking' || snapshot.phase === 'thinking') {
              current.transport.session.interrupt();
            }
            recordTurn(current, true);
            current.userText = input;
          }
          current.transport.session.sendText(input);
          if (isS2s) publish({ liveUserTranscript: input });
        } catch (error) {
          fail(current, error);
        }
      },
      getCallSnapshot: () => snapshot,
      subscribeCall(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    async dispose() {
      disposed = true;
      unsubscribeBackground();
      try {
        if (current) await end(current);
      } finally {
        listeners.clear();
      }
    },
  };
}
