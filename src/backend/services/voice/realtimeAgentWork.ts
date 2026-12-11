import type {
  RealtimeToolCall,
  RealtimeToolDefinition,
} from '@cherrystudio/voice-runtime/contracts';
import * as z from 'zod';

import type { AgentEvent, AgentProtocol } from '@/shared/contracts/agent';
import type { RealtimeVoiceWork } from '@/shared/contracts/voice';
import { safeParseJson } from '@/shared/utils/safeParseJson';

const SubmitWork = z.object({
  text: z.string().trim().min(1),
  mode: z.enum(['follow-up', 'steer']),
});
const WorkTarget = z.object({ turnId: z.string().min(1).optional() });

export const REALTIME_AGENT_TOOLS: readonly RealtimeToolDefinition[] = [
  {
    name: 'submit_work',
    description:
      'Submit a task to the Agent and return immediately. Use follow-up to queue it, or steer to guide the current run.',
    parameters: {
      type: 'object',
      required: ['text', 'mode'],
      properties: {
        text: { type: 'string' },
        mode: { type: 'string', enum: ['follow-up', 'steer'] },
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
}: {
  agent: RealtimeAgentWorkHost;
  sessionId: string;
  onChange(work: RealtimeVoiceWork): void;
  onTerminal(work: RealtimeVoiceWork): void;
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

  async function admitWork(text: string, mode: 'follow-up' | 'steer' = 'follow-up') {
    await ensureObservation();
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

  function submit(text: string, mode: 'follow-up' | 'steer' = 'follow-up') {
    const next = admission.then(() => admitWork(text, mode));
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
        if (input.success) return submit(input.data.text, input.data.mode);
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
