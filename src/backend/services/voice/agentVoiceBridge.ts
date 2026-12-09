import type { CascadeChatResponder } from '@cherrystudio/voice-runtime/cascade';
import type {
  RealtimeToolCall,
  RealtimeToolDefinition,
} from '@cherrystudio/voice-runtime/contracts';
import * as z from 'zod';

import { agentSessionMessageService } from '@/backend/data/services/AgentSessionMessageService';
import { raceAbort } from '@/backend/utils/raceAbort';
import type { AgentEvent, AgentMessageView, AgentProtocol } from '@/shared/contracts/agent';
import {
  VoiceError,
  type VoiceCallAgentTarget,
  type VoiceCallDelegation,
} from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';

const logger = loggerService.withContext('AgentVoiceBridge');

type VoiceAgent = Pick<
  AgentProtocol,
  'observeSession' | 'submitMessage' | 'startSession' | 'cancelTurn'
>;

export function createAgentVoiceBridge(
  agent: VoiceAgent,
  target: VoiceCallAgentTarget,
): CascadeChatResponder {
  const { sessionId, agentId, modelId } = target;
  let needsStart = Boolean(agentId);
  let admissionTail = Promise.resolve();

  return {
    async *respond({ text, cutNote, signal }) {
      signal.throwIfAborted();
      const assistantMessageId = globalThis.crypto.randomUUID();
      const userMessageId = globalThis.crypto.randomUUID();
      const deltas: string[] = [];
      const delivered = new Map<string, string>();
      let pending = Promise.withResolvers<void>();
      let turnId: string | undefined;
      let unsubscribe: (() => void) | undefined;
      let settled = false;
      let failure: VoiceError | undefined;

      function append(partId: string, value: string) {
        if (!value) return;
        delivered.set(partId, (delivered.get(partId) ?? '') + value);
        deltas.push(value);
        pending.resolve();
      }

      function readMessage(message: AgentMessageView, isFinal: boolean) {
        if (message.id !== assistantMessageId || settled) return;
        turnId = message.turnId ?? turnId;
        for (const part of message.parts) {
          if (part.type !== 'text') continue;
          const previous = delivered.get(part.id) ?? '';
          if (part.text.startsWith(previous)) append(part.id, part.text.slice(previous.length));
        }
        if (!isFinal) return;
        settled = true;
        if (message.status !== 'success')
          failure = new VoiceError('failed', 'The Agent did not complete the voice turn.');
        pending.resolve();
      }

      function onEvent(event: AgentEvent) {
        if (settled) return;
        if (event.type === 'message.created' || event.type === 'message.finalized') {
          readMessage(event.message, event.type === 'message.finalized');
        } else if (event.type === 'message.delta' && event.messageId === assistantMessageId) {
          const { delta } = event;
          if (delta.op === 'text.append') append(delta.partId, delta.text);
          if (delta.op === 'part.add' && delta.part.type === 'text') {
            const previous = delivered.get(delta.part.id) ?? '';
            if (delta.part.text.startsWith(previous))
              append(delta.part.id, delta.part.text.slice(previous.length));
          }
        } else if (event.type === 'runtime.failed') {
          failure = new VoiceError('failed', 'The Agent session became unavailable.');
          settled = true;
          pending.resolve();
        }
      }

      const admission = admissionTail.then(async () => {
        signal.throwIfAborted();
        const input = {
          sessionId,
          userMessageId,
          assistantMessageId,
          modelId,
          parts: [{ type: 'text' as const, text: cutNote ? `${cutNote}\n\n${text}` : text }],
        };
        if (!needsStart) {
          const observation = await agent.observeSession(sessionId, onEvent);
          unsubscribe = observation.unsubscribe;
          signal.throwIfAborted();
          const submission = await agent.submitMessage(input);
          turnId = submission.turnId;
          return;
        }

        await agent.startSession({ ...input, agentId: agentId! });
        needsStart = false;
        // A Draft does not exist to observe before its first submission is admitted.
        // Buffer events until the observation's captured snapshot has been applied.
        const buffered: AgentEvent[] = [];
        let replayed = false;
        const observation = await agent.observeSession(sessionId, (event) => {
          if (replayed) onEvent(event);
          else buffered.push(event);
        });
        unsubscribe = observation.unsubscribe;
        const live = [
          observation.snapshot.streamingMessage,
          ...(observation.snapshot.additionalMessages ?? []),
        ].find((message) => message?.id === assistantMessageId);
        if (live) readMessage(live, !['pending', 'streaming'].includes(live.status));
        buffered.forEach(onEvent);
        replayed = true;
        if (!live && !settled) {
          const result = await agentSessionMessageService.readSelection(sessionId, [
            assistantMessageId,
          ]);
          const stored = result.messages[0];
          if (stored) readMessage(stored, !['pending', 'streaming'].includes(stored.status));
        }
      });
      admissionTail = admission.then(
        () => undefined,
        () => undefined,
      );

      try {
        await raceAbort(admission, signal);
        for (;;) {
          signal.throwIfAborted();
          for (const delta of deltas.splice(0)) {
            signal.throwIfAborted();
            yield delta;
          }
          if (failure) throw failure;
          if (settled && !deltas.length) return;
          if (deltas.length) continue;
          pending = Promise.withResolvers<void>();
          await raceAbort(pending.promise, signal);
        }
      } finally {
        if (!settled || signal.aborted) {
          // A submission may win admission just as voice interrupts. Wait for its identity
          // before cancelling so a different operation on the same Session stays untouched.
          const cancel = async () => {
            await admissionTailForTurn;
            unsubscribe?.();
            if (turnId && !settled) await agent.cancelTurn({ sessionId, turnId });
          };
          const admissionTailForTurn = admission.then(
            () => undefined,
            () => undefined,
          );
          if (signal.aborted) {
            void cancel().catch(() => logger.warn('Could not cancel the voice Agent turn'));
          } else {
            await cancel();
          }
        } else {
          unsubscribe?.();
        }
      }
    },
  };
}

export const delegateToAgentTool: RealtimeToolDefinition = {
  name: 'delegate_to_agent',
  description:
    'Ask the configured Cherry Agent to handle a task requiring its model or tools. Continue the voice conversation while the task runs. Report the result when it arrives.',
  parameters: {
    type: 'object',
    properties: {
      task: { type: 'string', description: 'The task and context needed to complete it.' },
    },
    required: ['task'],
  },
};

const delegationInput = z.object({ task: z.string().trim().min(1) });

export function createVoiceDelegation(
  responder: CascadeChatResponder,
  signal: AbortSignal,
  onActive: (delegation: VoiceCallDelegation | null) => void,
  submitResult: (callId: string, output: string) => void,
) {
  const calls = new Set<string>();
  const active = new Map<string, VoiceCallDelegation>();
  return (call: RealtimeToolCall) => {
    if (signal.aborted || call.name !== delegateToAgentTool.name || calls.has(call.callId)) return;
    calls.add(call.callId);
    let task: string;
    try {
      task = delegationInput.parse(JSON.parse(call.argumentsJson)).task;
    } catch {
      submitResult(call.callId, JSON.stringify({ error: 'A non-empty task is required.' }));
      return;
    }
    const delegation = Object.freeze({ callId: call.callId, task });
    active.set(call.callId, delegation);
    onActive(active.values().next().value ?? null);
    async function execute() {
      let output: string;
      try {
        let text = '';
        for await (const delta of responder.respond({ text: task, signal })) text += delta;
        output = JSON.stringify({ text });
      } catch {
        output = JSON.stringify({ error: 'The Agent could not complete the task.' });
      }
      try {
        if (!signal.aborted) submitResult(call.callId, output);
      } finally {
        active.delete(call.callId);
        if (!signal.aborted) onActive(active.values().next().value ?? null);
      }
    }
    void execute().catch(() => logger.warn('Could not submit a voice delegation result'));
  };
}
