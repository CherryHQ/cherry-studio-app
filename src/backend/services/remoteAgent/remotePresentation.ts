import type { AgentPart } from '@cherrystudio/remote-protocol/agent';

import { AgentMessagePartSchema } from '@/shared/contracts/agent';
import type { RemoteMessagePart } from '@/shared/contracts/remoteAgent';

type PresentationPart = Extract<RemoteMessagePart, { kind: 'presentation' }>['part'];

export function isPresentationData(part: AgentPart): part is Extract<AgentPart, { kind: 'data' }> {
  return (
    part.kind === 'data' &&
    [
      'source-url',
      'data-compaction-anchor',
      'data-scheduled-run-report',
      'data-search-suggestions',
    ].includes(part.name)
  );
}

/** Desktop envelopes may include transport metadata; only the shared content fields survive. */
export function readPresentationPart(part: AgentPart): PresentationPart | undefined {
  if (part.kind !== 'data' || !isPresentationData(part) || !('text' in part.content)) return;
  let value: unknown;
  try {
    value = JSON.parse(part.content.text);
  } catch {
    return;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const record = value as Record<string, unknown>;
  if (part.name === 'data-scheduled-run-report') {
    const raw = record.data;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const dataRecord = raw as Record<string, unknown>;
    const taskName = typeof dataRecord.taskName === 'string' ? dataRecord.taskName.trim() : '';
    // Keep only safe marker metadata; internal report prose written for the receiving Agent stays private.
    const parsed = AgentMessagePartSchema.safeParse({
      id: part.partId,
      type: part.name,
      data: {
        taskId: dataRecord.taskId,
        ...(taskName ? { taskName } : {}),
        runId: dataRecord.runId,
        firedAt: dataRecord.firedAt,
        ...(typeof dataRecord.failed === 'boolean' ? { failed: dataRecord.failed } : {}),
      },
    });
    return parsed.success && parsed.data.type === 'data-scheduled-run-report'
      ? parsed.data
      : undefined;
  }
  const fields =
    part.name === 'source-url'
      ? { sourceId: record.sourceId, url: record.url, title: record.title }
      : { data: record.data };
  const parsed = AgentMessagePartSchema.safeParse({ id: part.partId, type: part.name, ...fields });
  if (
    parsed.success &&
    (parsed.data.type === 'source-url' ||
      parsed.data.type === 'data-compaction-anchor' ||
      parsed.data.type === 'data-search-suggestions')
  )
    return parsed.data;
}
