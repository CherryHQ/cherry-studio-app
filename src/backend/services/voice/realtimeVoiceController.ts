import {
  createGeminiLiveSession,
  createOpenAiRealtimeSession,
  createVolcengineRealtimeSession,
} from '@cherrystudio/voice-runtime/adapters';
import { getVoiceVendor } from '@cherrystudio/voice-runtime/catalog';
import {
  VoiceRuntimeError,
  type RealtimeVoiceEvent,
  type RealtimeVoiceSession,
  type VoiceCredential,
} from '@cherrystudio/voice-runtime/contracts';

import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';
import type { AgentProtocol } from '@/shared/contracts/agent';
import {
  VoiceError,
  type RealtimeAudioRoute,
  type RealtimeNoiseReduction,
  type RealtimeVadEagerness,
  type RealtimeVoiceModule,
  type VoiceErrorCode,
} from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { UniqueModelId } from '@/shared/data/types/model';

import type { CloudVoiceAdapters } from './cloudVoiceAdapters';
import { createNativeDuplexAudioSession, type NativeDuplexAudioSession } from './nativeDuplexAudio';
import {
  createRealtimeAgentWork,
  REALTIME_AGENT_TOOLS,
  type RealtimeAgentWorkHost,
} from './realtimeAgentWork';
import {
  buildRealtimeVoiceInstructions,
  type RealtimeSessionContext,
} from './realtimeSessionContext';
import {
  createRealtimePcmDecoder,
  createRealtimeSocket,
  observeOpenAiInputTranscripts,
  pcmAudioLevel,
  REALTIME_PLAYBACK_RATE,
} from './realtimeVoiceAudio';
import { createRealtimeVoiceStore } from './realtimeVoiceStore';
import type { createVoiceRuntime } from './VoiceRuntime';

const logger = loggerService.withContext('RealtimeVoice');
const CONNECT_TIMEOUT_MS = 15_000;

export function voiceTurnMessageId(callId: string, turnId: string): string {
  return `voice:${callId}:${turnId}`;
}

type Selection = Omit<Awaited<ReturnType<CloudVoiceAdapters['resolveRealtime']>>, 'modelName'> & {
  uniqueModelId?: UniqueModelId;
  modelName?: string;
  route: RealtimeAudioRoute;
  voiceId: string;
  delegate: boolean;
  language?: string;
  vadEagerness?: RealtimeVadEagerness;
  noiseReduction?: RealtimeNoiseReduction;
  context?: RealtimeSessionContext;
};
type Lease = ReturnType<ReturnType<typeof createVoiceRuntime>['claimRealtime']>;
type CallOwner = {
  callId: string;
  sessionId: string;
  uniqueModelId?: UniqueModelId;
  modelName?: string;
  lease: Lease;
  abort: AbortController;
  startup: Promise<void>;
  ending?: Promise<void>;
  session?: RealtimeVoiceSession;
  audio?: NativeDuplexAudioSession;
  work?: ReturnType<typeof createRealtimeAgentWork>;
  getWork?: () => ReturnType<typeof createRealtimeAgentWork>;
  interrupt?: () => Promise<void>;
  sendText?: (text: string) => void;
  persistQueue: Promise<void>;
  persistedTurns: Map<string, string>;
  persistFailed?: true;
  cleanups: (() => void)[];
};

type SessionHooks = {
  onOpenAiInput(id: string, text: string, final: boolean): void;
  addCleanup(cleanup: () => void): void;
};

function createProviderSession(
  {
    vendor,
    credential,
    modelId,
    voiceId,
    delegate,
    language,
    vadEagerness,
    noiseReduction,
    context,
  }: Selection,
  hooks: SessionHooks,
) {
  const capabilities = getVoiceVendor(vendor).realtimeCapabilities;
  const instructions = buildRealtimeVoiceInstructions(context, delegate);
  const options = {
    credential: credential satisfies VoiceCredential,
    model: modelId,
    voiceId: voiceId || undefined,
    ...(capabilities?.supportsLanguage && language ? { language } : {}),
    instructions,
    ...(delegate ? { tools: REALTIME_AGENT_TOOLS } : {}),
  };
  const deps = { createWebSocket: createRealtimeSocket };
  switch (vendor) {
    case 'openai': {
      const session = createOpenAiRealtimeSession(
        {
          ...options,
          ...(capabilities?.supportsVadEagerness && vadEagerness ? { vadEagerness } : {}),
          ...(capabilities?.supportsNoiseReduction && noiseReduction ? { noiseReduction } : {}),
        },
        {
          createWebSocket(url, config) {
            const socket = createRealtimeSocket(url, config);
            hooks.addCleanup(observeOpenAiInputTranscripts(socket, hooks.onOpenAiInput));
            return socket;
          },
        },
      );
      return {
        ...session,
        subscribe: (listener: Parameters<RealtimeVoiceSession['subscribe']>[0]) =>
          session.subscribe((event) => {
            if (event.type !== 'user_transcript') listener(event);
          }),
      };
    }
    case 'gemini':
      return createGeminiLiveSession(options, deps);
    case 'volcengine':
      return createVolcengineRealtimeSession(
        {
          ...options,
          ...(context?.agentName ? { botName: context.agentName } : {}),
        },
        deps,
      );
    default:
      throw new VoiceError('unsupported', 'The selected voice model cannot start a realtime call.');
  }
}

function errorCode(error: unknown): VoiceErrorCode {
  if (error instanceof VoiceError) return error.code;
  if (error instanceof VoiceRuntimeError) {
    if (error.code === 'unauthorized' || error.code === 'invalid-config')
      return 'provider-not-configured';
    if (error.code === 'invalid-voice' || error.code === 'unsupported') return error.code;
  }
  return 'failed';
}

export function createRealtimeVoiceController({
  claim,
  resolveSelection,
  resolveSessionContext,
  requestMicrophone,
  getAgent,
  openAudio = createNativeDuplexAudioSession,
  createSession = createProviderSession,
}: {
  claim(sessionId: string): Lease;
  resolveSelection(signal: AbortSignal): Promise<Selection>;
  resolveSessionContext?(
    sessionId: string,
    signal: AbortSignal,
  ): Promise<RealtimeSessionContext | undefined>;
  requestMicrophone(signal: AbortSignal): Promise<void>;
  getAgent(): RealtimeAgentWorkHost & Pick<AgentProtocol, 'recordVoiceTurn'>;
  openAudio?: typeof createNativeDuplexAudioSession;
  createSession?: typeof createProviderSession;
}): RealtimeVoiceModule {
  const store = createRealtimeVoiceStore();
  let current: CallOwner | undefined;

  function enqueuePersistedTurns(owner: CallOwner) {
    const call = store.getCall();
    if (!call || call.id !== owner.callId) return owner.persistQueue;
    const pending = call.transcript.filter((turn) => {
      if (turn.isDraft || !turn.text.trim()) return false;
      const signature = `${turn.text.trim()}\0${turn.interrupted ? '1' : '0'}`;
      return owner.persistedTurns.get(turn.id) !== signature;
    });
    if (!pending.length) return owner.persistQueue;
    for (const turn of pending) {
      const text = turn.text.trim();
      const signature = `${text}\0${turn.interrupted ? '1' : '0'}`;
      owner.persistedTurns.set(turn.id, signature);
      owner.persistQueue = owner.persistQueue.then(async () => {
        try {
          await getAgent().recordVoiceTurn({
            sessionId: owner.sessionId,
            messageId: voiceTurnMessageId(owner.callId, turn.id),
            callId: owner.callId,
            turnId: turn.id,
            role: turn.role,
            text,
            ...(turn.interrupted ? { interrupted: true } : {}),
            ...(turn.role === 'assistant' && owner.uniqueModelId
              ? { modelId: owner.uniqueModelId }
              : {}),
            ...(turn.role === 'assistant' && owner.modelName ? { modelName: owner.modelName } : {}),
          });
        } catch {
          if (owner.persistedTurns.get(turn.id) === signature) {
            owner.persistedTurns.delete(turn.id);
          }
          owner.persistFailed = true;
          logger.warn('Realtime voice turn could not be saved');
          if (store.getCall()?.id === owner.callId) {
            store.update({ persistFailed: true });
          }
        }
      });
    }
    return owner.persistQueue;
  }

  async function flushBeforeWork(owner: CallOwner, acknowledgment?: string) {
    store.settleTranscript();
    const ack = acknowledgment?.trim();
    const latest = store.getCall()?.transcript.at(-1);
    if (ack && latest?.role !== 'assistant') {
      store.updateTranscript('assistant', ack, true);
    }
    await enqueuePersistedTurns(owner);
  }

  function end(owner: CallOwner, failure?: VoiceErrorCode) {
    if (owner.ending) return owner.ending;
    owner.ending = Promise.resolve().then(async () => {
      owner.abort.abort();
      owner.work?.dispose();
      for (const cleanup of owner.cleanups.splice(0)) cleanup();
      await owner.startup.catch(() => undefined);
      const resources = await Promise.allSettled([owner.session?.close(), owner.audio?.stop()]);
      if (resources.some((resource) => resource.status === 'rejected')) {
        logger.warn('Realtime voice transport cleanup failed');
        failure ??= 'failed';
      }
      owner.lease.release();

      store.settleTranscript();
      await enqueuePersistedTurns(owner);
      current = undefined;
      store.update({
        phase: 'closed',
        error: failure,
        ...(owner.persistFailed ? { persistFailed: true } : {}),
      });
    });
    store.update({ phase: 'ending' });
    store.setLevels({ input: 0, output: 0 });
    return owner.ending;
  }

  function fail(owner: CallOwner, error: unknown) {
    if (!owner.ending && !owner.lease.signal.aborted) void end(owner, errorCode(error));
  }

  async function connect(owner: CallOwner, sessionId: string) {
    const linked = linkAbortSignals([owner.lease.signal, owner.abort.signal]);
    owner.cleanups.push(linked.dispose);
    const signal = linked.signal;
    // An aborted replacement still joins the old native operation before giving up the lease.
    await owner.lease.ready;
    signal.throwIfAborted();
    const [selection, sessionContext] = await Promise.all([
      raceAbort(resolveSelection(signal), signal),
      resolveSessionContext
        ? raceAbort(resolveSessionContext(sessionId, signal), signal).catch(() => undefined)
        : Promise.resolve(undefined),
    ]);
    const canDelegate =
      selection.delegate &&
      Boolean(getVoiceVendor(selection.vendor).realtimeCapabilities?.supportsTools);
    await requestMicrophone(signal);
    signal.throwIfAborted();
    owner.uniqueModelId = selection.uniqueModelId;
    owner.modelName = selection.modelName ?? selection.modelId;
    store.update({
      route: selection.route,
      vendorId: selection.vendor,
      uniqueModelId: selection.uniqueModelId,
      modelId: selection.modelId,
      modelName: owner.modelName,
      canDelegate,
    });

    const session = (owner.session = createSession(
      { ...selection, delegate: canDelegate, context: sessionContext ?? selection.context },
      {
        onOpenAiInput: (id, text, final) => {
          if (owner.ending) return;
          store.updateTranscript('user', text, final, id);
          if (final) void enqueuePersistedTurns(owner);
        },
        addCleanup: (cleanup) => owner.cleanups.push(cleanup),
      },
    ));
    const audio = (owner.audio = await openAudio({
      playbackSampleRate: REALTIME_PLAYBACK_RATE,
      route: selection.route,
      signal,
    }));
    signal.throwIfAborted();
    const decode = createRealtimePcmDecoder(selection.vendor === 'openai');
    const ready = Promise.withResolvers<void>();
    const attempt = new AbortController();
    const handshake = linkAbortSignals([signal, attempt.signal]);
    const timeout = setTimeout(
      () => attempt.abort(new VoiceError('failed', 'Voice setup timed out.')),
      CONNECT_TIMEOUT_MS,
    );
    let connected = false;
    let hasPlayback = false;
    let suppressAudio = false;
    let generation = 0;
    let playback = Promise.resolve();
    let responding = false;
    let pendingTools = 0;
    const outgoing: (() => void)[] = [];

    function report(error: unknown) {
      if (owner.ending || signal.aborted) return;
      if (connected) fail(owner, error);
      else attempt.abort(error);
    }

    function sendPending() {
      if (
        owner.ending ||
        signal.aborted ||
        !connected ||
        responding ||
        pendingTools ||
        !outgoing.length
      )
        return;
      try {
        while (outgoing.length > 0 && !responding) {
          outgoing.shift()?.();
          responding = selection.vendor === 'openai';
        }
      } catch (error) {
        report(error);
      }
    }

    function queuePlayback(operation: () => void | Promise<void>) {
      const version = generation;
      playback = playback
        .then(async () => {
          if (version === generation && !owner.ending) await operation();
        })
        .catch(report);
    }

    function flush(heardText?: string) {
      suppressAudio = true;
      generation++;
      hasPlayback = false;
      store.setLevels({ output: 0 });
      store.settleTranscript('assistant', { heardText, interrupted: true });
      void enqueuePersistedTurns(owner);
      return audio.sink.flush();
    }

    owner.getWork = () => {
      return (owner.work ??= createRealtimeAgentWork({
        agent: getAgent(),
        sessionId,
        beforeSubmitWork: (acknowledgment) => flushBeforeWork(owner, acknowledgment),
        onChange: (work) => store.update({ work }),
        onTerminal(work) {
          if (!canDelegate) return;
          outgoing.push(() => session.sendText(`[Agent work update] ${JSON.stringify(work)}`));
          sendPending();
        },
      }));
    };

    function onEvent(event: RealtimeVoiceEvent) {
      if (signal.aborted || owner.ending) return;
      switch (event.type) {
        case 'phase': {
          const { phase } = event;
          if (phase === 'closed' || phase === 'error') {
            report(new VoiceRuntimeError('network', 'The realtime voice connection ended.'));
          } else if (!connected) {
            if (phase === 'listening') ready.resolve();
          } else if (phase !== 'idle' && phase !== 'connecting') {
            if (phase === 'thinking') {
              suppressAudio = false;
              if (selection.vendor === 'openai') responding = true;
            }
            if (!(phase === 'listening' && hasPlayback) && !(phase === 'speaking' && suppressAudio))
              store.update({ phase });
          }
          break;
        }
        case 'user_transcript':
          if (selection.vendor === 'gemini') suppressAudio = false;
          store.updateTranscript('user', event.text, event.final);
          if (event.final) void enqueuePersistedTurns(owner);
          break;
        case 'assistant_transcript':
          if (!suppressAudio) store.updateTranscript('assistant', event.fullText, false);
          break;
        case 'audio':
          if (suppressAudio || event.chunk.encoding !== 'pcm16') break;
          hasPlayback = true;
          queuePlayback(async () => {
            store.setLevels({ output: pcmAudioLevel(event.chunk.data) });
            await audio.sink.write(event.chunk);
          });
          break;
        case 'barge_in':
          if (event.stage === 'confirmed' && !suppressAudio) {
            const played = hasPlayback ? audio.sink.getPlayedDurationMs?.() : undefined;
            void Promise.resolve(flush()).catch(report);
            if (selection.vendor === 'openai' && played !== undefined) session.interrupt(played);
          }
          break;
        case 'turn_complete': {
          responding = false;
          suppressAudio = false;
          store.settleTranscript();
          void enqueuePersistedTurns(owner);
          const version = generation;
          if (hasPlayback)
            queuePlayback(async () => {
              await audio.sink.finish?.();
              if (owner.ending || version !== generation) return;
              hasPlayback = false;
              store.setLevels({ output: 0 });
              if (store.getCall()?.phase === 'speaking') store.update({ phase: 'listening' });
            });
          sendPending();
          break;
        }
        case 'tool_call':
          if (canDelegate) {
            // Give the provider the admission receipt before any buffered terminal update.
            pendingTools++;
            void owner
              .getWork?.()
              .handle(event.call)
              .catch(() => ({ status: 'failed' }))
              .then((output) => {
                pendingTools--;
                if (owner.ending) return;
                outgoing.unshift(() =>
                  session.submitToolResult?.(event.call.callId, JSON.stringify(output)),
                );
                sendPending();
              })
              .catch(report);
          }
          break;
        case 'error':
          report(event.error);
          break;
      }
    }

    try {
      owner.cleanups.push(session.subscribe(onEvent));
      await raceAbort(session.connect(handshake.signal), handshake.signal);
      await raceAbort(ready.promise, handshake.signal);
      signal.throwIfAborted();
    } finally {
      clearTimeout(timeout);
      handshake.dispose();
    }

    connected = true;
    owner.cleanups.push(
      audio.onPcm((base64) => {
        if (store.getCall()?.muted || owner.ending || signal.aborted) return;
        try {
          session.sendAudio(decode(base64));
        } catch (error) {
          report(error);
        }
      }),
      audio.onLevel((input) => {
        if (!store.getCall()?.muted && !owner.ending) store.setLevels({ input });
      }),
      audio.onEvent((event) => {
        if (event.type === 'interrupted') void end(owner, 'failed');
        if (
          event.type === 'route-changed' &&
          (event.route === 'speaker' || event.route === 'earpiece')
        )
          store.update({ route: event.route });
      }),
    );
    owner.interrupt = async () => {
      const phase = store.getCall()?.phase;
      if (
        owner.ending ||
        suppressAudio ||
        (!hasPlayback && phase !== 'thinking' && phase !== 'speaking')
      )
        return;
      const played = audio.sink.getPlayedDurationMs?.();
      const flushed = flush();
      store.update({ phase: 'interrupted' });
      session.interrupt(played);
      await flushed;
    };
    owner.sendText = (text) => {
      store.settleTranscript('user');
      store.updateTranscript('user', text, true);
      void enqueuePersistedTurns(owner);
      session.sendText(text);
    };
    store.update({ phase: 'listening', startedAt: Date.now() });
  }

  async function start(sessionId: string, reconnecting = false) {
    if (current) throw new VoiceError('busy', 'A realtime call is already active.');
    const callId = globalThis.crypto.randomUUID();
    const lease = claim(sessionId);
    const owner: CallOwner = {
      callId,
      sessionId,
      lease,
      abort: new AbortController(),
      startup: Promise.resolve().then(() => connect(owner, sessionId)),
      persistQueue: Promise.resolve(),
      persistedTurns: new Map(),
      cleanups: [],
    };
    current = owner;
    const abort = () => {
      void end(owner);
    };
    lease.signal.addEventListener('abort', abort, { once: true });
    owner.cleanups.push(() => lease.signal.removeEventListener('abort', abort));
    store.replace({
      id: callId,
      sessionId,
      phase: reconnecting ? 'reconnecting' : 'connecting',
      startedAt: null,
      route: 'speaker',
      muted: false,
      minimized: false,
      transcript: [],
      work: null,
    });
    try {
      await owner.startup;
    } catch (error) {
      if (owner.ending) return owner.ending;
      await end(owner, errorCode(error));
    }
  }

  return {
    getCall: store.getCall,
    subscribe: store.subscribe,
    getLevels: store.getLevels,
    subscribeLevels: store.subscribeLevels,
    start,
    end: () => (current ? end(current) : Promise.resolve()),
    dismiss() {
      if (store.getCall()?.phase === 'closed') store.replace(null);
    },
    setMinimized(minimized) {
      if (store.getCall() && store.getCall()?.phase !== 'closed') {
        store.update({ minimized });
      }
    },
    async reconnect() {
      const call = store.getCall();
      if (!call) return;
      if (current) await end(current);
      await start(call.sessionId, true);
    },
    async setMuted(muted) {
      const owner = current;
      if (!owner?.audio || owner.ending || !store.getCall()?.startedAt) return;
      // Gate audio events immediately; a native acknowledgement can arrive after another press.
      store.update({ muted });
      if (muted) store.setLevels({ input: 0 });
      try {
        await owner.audio.setMuted(muted);
      } catch (error) {
        fail(owner, error);
      }
    },
    async setRoute(route) {
      const owner = current;
      if (!owner?.audio || owner.ending || !store.getCall()?.startedAt) return;
      try {
        await owner.audio.setRoute(route);
        if (!owner.ending) store.update({ route });
      } catch (error) {
        fail(owner, error);
      }
    },
    async interrupt() {
      const owner = current;
      if (!owner) return;
      try {
        await owner.interrupt?.();
      } catch (error) {
        fail(owner, error);
      }
    },
    sendText(text) {
      const owner = current;
      const input = text.trim();
      if (!owner || owner.ending || !owner.sendText || !input) return;
      void (async () => {
        await owner.interrupt?.();
        if (!owner.ending) owner.sendText?.(input);
      })().catch((error: unknown) => fail(owner, error));
    },
    async sendToSession(text) {
      const call = store.getCall();
      const owner = current;
      const input = text.trim();
      if (!call || !owner || owner.ending || !input || !call.startedAt) return;
      await owner.getWork?.().submit(input);
    },
    async stopWork() {
      const call = store.getCall();
      if (call?.work) await current?.work?.stop(call.work.turnId);
    },
  };
}
