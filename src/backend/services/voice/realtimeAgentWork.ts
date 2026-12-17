import type {
  RealtimeToolCall,
  RealtimeToolDefinition,
} from '@cherrystudio/voice-runtime/contracts';
import * as z from 'zod';

import type { AgentEvent, AgentProtocol } from '@/shared/contracts/agent';
import type { RealtimeVoiceWork } from '@/shared/contracts/voice';
import { safeParseJson } from '@/shared/utils/safeParseJson';

const SubmitWork = z
  .object({
    instruction: z.string().trim().min(1).optional(),
    text: z.string().trim().min(1).optional(),
    acknowledgment: z.string().trim().min(1).optional(),
    mode: z.enum(['follow-up', 'steer']).optional(),
  })
  .refine((value) => Boolean(value.instruction || value.text), {
    message: 'Task instruction is required.',
  });
const WorkTarget = z.object({ turnId: z.string().min(1).optional() });

export const REALTIME_AGENT_TOOLS: readonly RealtimeToolDefinition[] = [
  {
    name: 'submit_work',
    description:
      'Delegate a task to the background Agent (pi-durable) session so it executes with tools. ' +
      'The background Agent does NOT receive the realtime voice conversation history, so you MUST extract a complete, self-contained task instruction (including concrete goals, files, decisions, and constraints agreed by voice) before calling this tool. ' +
      'ONLY call this when the user genuinely needs tools, workspace inspection/edits, live lookups, MCP/skills, structured code/documents in the session, or explicitly asks the Agent to perform work. ' +
      'Do NOT call this for quick conversational Q&A, general knowledge, simple explanations, or brainstorming that you can answer directly by voice.',
    parameters: {
      type: 'object',
      required: ['instruction'],
      properties: {
        instruction: {
          type: 'string',
          description:
            'Complete, self-contained task instruction extracted from the voice discussion for the background Agent.',
        },
        acknowledgment: {
          type: 'string',
          description:
            'Brief 1-sentence realtime voice reply acknowledging delegation (shown before the extracted task in the timeline if you have not already spoken a reply).',
        },
        mode: {
          type: 'string',
          enum: ['follow-up', 'steer'],
          description:
            'Use "follow-up" (default) to start or queue after current work; use "steer" to redirect an active run.',
        },
      },
    },
  },
  ...(
    [
      ['get_work_status', 'Check the status of submitted Agent work.'],
      ['stop_work', 'Stop submitted Agent work.'],
    ] as const
  ).map(([name, description]) => ({
    name,
    description,
    parameters: { type: 'object', properties: { turnId: { type: 'string' } } },
  })),
];

export function isTerminalVoiceWork(status: RealtimeVoiceWork['status']) {
  return (
    status === 'completed' ||
    status === 'failed' ||
    status === 'cancelled' ||
    status === 'interrupted'
  );
}

export type RealtimeAgentWorkHost = Pick<
  AgentProtocol,
  'submitMessage' | 'steerQueuedInput' | 'cancelTurn' | 'getSessionStatus' | 'observeSession'
>;

export function createRealtimeAgentWork({
  agent,
  sessionId,
  onChange,
  onTerminal,
  beforeSubmitWork,
}: {
  agent: RealtimeAgentWorkHost;
  sessionId: string;
  onChange(work: RealtimeVoiceWork): void;
  onTerminal(work: RealtimeVoiceWork): void;
  beforeSubmitWork?: (acknowledgment?: string) => Promise<void>;
}) {
  const work = new Map<string, RealtimeVoiceWork>();
  const observed = new Map<string, RealtimeVoiceWork>();
  let latestId: string | undefined;
  let pendingSubmissions = 0;
  let admission = Promise.resolve();
  let disposed = false;
  let unsubscribe: (() => void) | undefined;
  let observation: Promise<void> | undefined;

  function publish(next: RealtimeVoiceWork) {
    if (disposed || work.get(next.turnId)?.status === next.status) return;
    const previous = work.get(next.turnId);
    if (previous && isTerminalVoiceWork(previous.status)) return;
    work.set(next.turnId, next);
    const visible = [...work.values()].findLast((item) => !isTerminalVoiceWork(item.status));
    onChange(visible ?? next);
    if (isTerminalVoiceWork(next.status)) onTerminal(next);
  }

  function observe(event: AgentEvent) {
    if (disposed) return;
    if (event.type === 'turn.updated') {
      const next = { turnId: event.turn.id, status: event.turn.status };
      if (work.has(next.turnId)) publish(next);
      else if (pendingSubmissions) observed.set(next.turnId, next);
    } else if (event.type === 'turn.deleted' && work.has(event.turnId)) {
      publish({ turnId: event.turnId, status: 'cancelled' });
    }
  }

  function ensureObservation() {
    observation ??= agent
      .observeSession(sessionId, observe)
      .then((subscription) => {
        if (disposed) subscription.unsubscribe();
        else unsubscribe = subscription.unsubscribe;
      })
      .catch((error: unknown) => {
        observation = undefined;
        throw error;
      });
    return observation;
  }

  async function admitWork(
    text: string,
    mode: 'follow-up' | 'steer' = 'follow-up',
    acknowledgment?: string,
  ) {
    await ensureObservation();
    if (disposed) throw new Error('The voice call has ended.');
    await beforeSubmitWork?.(acknowledgment);
    if (disposed) throw new Error('The voice call has ended.');
    pendingSubmissions++;
    try {
      const result = await agent.submitMessage({
        sessionId,
        userMessageId: globalThis.crypto.randomUUID(),
        assistantMessageId: globalThis.crypto.randomUUID(),
        parts: [{ type: 'text', text }],
      });
      latestId = result.turnId;
      const current = agent.getSessionStatus(sessionId);
      const next =
        observed.get(result.turnId) ??
        (current?.turnId === result.turnId
          ? current
          : { turnId: result.turnId, status: 'queued' as const });
      publish(next);
      if (mode === 'steer' && next.status === 'queued') {
        await agent.steerQueuedInput({ sessionId, turnId: result.turnId });
      }
      return work.get(result.turnId) ?? next;
    } finally {
      pendingSubmissions--;
      if (!pendingSubmissions) observed.clear();
    }
  }

  function submit(
    text: string,
    mode: 'follow-up' | 'steer' = 'follow-up',
    acknowledgment?: string,
  ) {
    const next = admission.then(() => admitWork(text, mode, acknowledgment));
    admission = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function status(turnId = latestId) {
    return turnId ? work.get(turnId) : undefined;
  }

  async function stop(turnId = latestId) {
    const target = status(turnId);
    if (!target || isTerminalVoiceWork(target.status)) return target;
    await agent.cancelTurn({ sessionId, turnId: target.turnId });
    return status(target.turnId);
  }

  return {
    submit,
    stop,
    async handle(call: RealtimeToolCall) {
      const parsed = safeParseJson(call.argumentsJson);
      const args = parsed.ok ? parsed.value : undefined;
      if (call.name === 'submit_work') {
        const input = SubmitWork.safeParse(args);
        const instruction = input.success ? (input.data.instruction ?? input.data.text) : undefined;
        if (input.success && instruction) {
          return submit(instruction, input.data.mode ?? 'follow-up', input.data.acknowledgment);
        }
      } else {
        const input = WorkTarget.safeParse(args);
        if (input.success && call.name === 'get_work_status')
          return status(input.data.turnId) ?? { status: 'not-found' };
        if (input.success && call.name === 'stop_work')
          return (await stop(input.data.turnId)) ?? { status: 'not-found' };
      }
      return { status: 'invalid-request' };
    },
    dispose() {
      disposed = true;
      unsubscribe?.();
    },
  };
}
