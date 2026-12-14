import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';

import type { Database } from '@/backend/data/db/DbService';
import { agentSessionMessageTable, agentSessionTable } from '@/backend/data/db/schemas';
import { SubagentTaskSchema, type SubagentRun, type SubagentTask } from '@/shared/contracts/agent';

// The parent records the request before preflight. Once admitted, the child answer owns
// its execution status. Only cancellation and failures without an answer need a local outcome.
type Delegation = Omit<SubagentRun, 'originId' | 'state' | 'answerStatus'> & {
  sessionId: string;
  modelId: SubagentTask['modelId'];
  fork: boolean;
  control?: 'stopping' | 'stopped' | 'interrupted' | 'failed';
};

type DelegationRow = {
  id: string;
  parentId: string;
  description: string;
  originId: string;
  callId: string;
  ownerAnswer: string;
  request: string;
  status: NonNullable<SubagentRun['answerStatus']> | null;
};

const answerStates = {
  pending: 'running',
  streaming: 'running',
  success: 'completed',
  error: 'failed',
  cancelled: 'stopped',
  interrupted: 'interrupted',
} as const;

function runState(request: Delegation, status: DelegationRow['status']): SubagentRun['state'] {
  if (request.control) return request.control;
  if (status) return answerStates[status];
  return request.endedAt === undefined ? 'queued' : 'interrupted';
}

export async function readSubagentTasks(db: Database, where: SQL) {
  const rows = await db.all<DelegationRow>(sql`
    SELECT child.id, child.owner_session_id AS "parentId", child.name AS description,
      child.spawn_message_id AS "originId", child.spawn_tool_call_id AS "callId",
      owner.id AS "ownerAnswer", request.value AS request, answer.status
    FROM agent_session AS child
    JOIN agent_session_message AS owner ON owner.session_id = child.owner_session_id
    JOIN json_each(owner.delegations, '$.calls') AS request
      ON json_extract(request.value, '$.sessionId') = child.id
    LEFT JOIN agent_session_message AS answer
      ON answer.id = json_extract(request.value, '$.answerId')
      AND answer.session_id = child.id AND answer.role = 'assistant'
    WHERE child.owner_session_id IS NOT NULL AND owner.delegations IS NOT NULL AND ${where}
    ORDER BY child.created_at, child.id, owner.pos, request.key
  `);
  const tasks = new Map<string, SubagentTask>();
  for (const row of rows) {
    const request: Delegation = JSON.parse(row.request);
    let task = tasks.get(row.id);
    if (!task) {
      task = {
        id: row.id,
        parentId: row.parentId,
        originId: row.originId,
        callId: row.callId,
        description: row.description,
        modelId: request.modelId,
        fork: request.fork,
        createdAt: request.createdAt,
        runs: [],
      };
      tasks.set(row.id, task);
    }
    task.runs.push({
      ...request,
      originId: row.ownerAnswer,
      answerStatus: row.status ?? undefined,
      state: runState(request, row.status),
    });
  }
  return Array.from(tasks.values(), (task) => SubagentTaskSchema.parse(task));
}

// Only owners with unacknowledged results need a recovery pass. Include their older
// calls too so a follow-up can still reuse the original session and history.
export const pendingSubagents = sql`child.id IN (
  SELECT json_extract(entry.value, '$.sessionId')
  FROM agent_session_message AS message, json_each(message.delegations, '$.calls') AS entry
  WHERE json_extract(message.delegations, '$.pending') = 1
    AND json_extract(entry.value, '$.endedAt') IS NULL
)`;

async function editDelegations(
  tx: Database,
  parentId: string,
  originId: string,
  edit: (calls: Delegation[]) => Delegation[],
) {
  const message = agentSessionMessageTable;
  const [owner] = await tx
    .select({ data: message.delegations })
    .from(message)
    .where(
      and(eq(message.sessionId, parentId), eq(message.id, originId), eq(message.role, 'assistant')),
    );
  if (!owner) throw new Error('Missing delegation owner.');
  const calls = edit(owner.data ? JSON.parse(owner.data).calls : []);
  const pending = calls.some((call) => call.endedAt === undefined);
  const data = calls.length ? JSON.stringify({ pending, calls }) : null;
  // Internal scheduling must not change the visible answer's edit timestamp.
  await tx.run(sql`UPDATE agent_session_message SET delegations = ${data} WHERE id = ${originId}`);
}

export async function saveDelegations(
  tx: Database,
  task: SubagentTask,
  changes: readonly SubagentRun[],
) {
  const first = task.runs[0]!;
  if (changes.some((run) => run.state === 'queued' && run.answerId === first.answerId)) {
    const [parent] = await tx
      .select({ agentId: agentSessionTable.agentId })
      .from(agentSessionTable)
      .where(
        and(eq(agentSessionTable.id, task.parentId), isNull(agentSessionTable.ownerSessionId)),
      );
    if (!parent) throw new Error('Missing parent session.');
    await tx.insert(agentSessionTable).values({
      id: task.id,
      ownerSessionId: task.parentId,
      spawnMessageId: task.originId,
      spawnToolCallId: task.callId,
      agentId: parent.agentId,
      name: task.description,
      isNameManuallyEdited: true,
      model: sql`(SELECT id FROM user_model WHERE id = ${task.modelId})`,
      workspaceFolderId: sql`(SELECT id FROM file_folder WHERE id = ${first.workspaceFolderId})`,
    });
  }
  for (const originId of new Set(changes.map((run) => run.originId))) {
    await editDelegations(tx, task.parentId, originId, (calls) => {
      for (const { state, answerStatus, originId: owner, ...run } of changes) {
        if (owner !== originId) continue;
        const call: Delegation = {
          ...run,
          sessionId: task.id,
          fork: task.fork,
          modelId: task.modelId,
        };
        if (
          (!answerStatus || answerStates[answerStatus] !== state) &&
          (state === 'stopping' ||
            state === 'stopped' ||
            state === 'interrupted' ||
            state === 'failed')
        )
          call.control = state;
        const index = calls.findIndex((item) => item.callId === run.callId);
        if (index < 0) {
          if (state !== 'queued') throw new Error('Delegation removed.');
          calls.push(call);
        } else {
          if (calls[index]!.answerId !== run.answerId) throw new Error('Conflicting delegation.');
          calls[index] = call;
        }
      }
      return calls;
    });
  }
}

export async function removeDelegationReferences(
  tx: Database,
  task: SubagentTask,
  removed: ReadonlySet<string>,
) {
  for (const id of new Set(task.runs.map((run) => run.originId))) {
    if (!removed.has(id)) {
      await editDelegations(tx, task.parentId, id, (calls) =>
        calls.filter((call) => call.sessionId !== task.id),
      );
    }
  }
}
