import * as z from 'zod';

import { requireModel } from './models';
import { rangeFields, timeRange } from './timeRange';
import {
  type ApplicationContext,
  appTool,
  ApplicationToolError,
  conflict,
  current,
  identifier,
  page,
} from './tool';

const listing = z.strictObject({
  session_id: identifier.optional().describe('current for this session, omit to browse.'),
  state: z.enum(['active', 'trash']).optional(),
  query: identifier.optional(),
  agent_id: identifier.optional(),
  ...rangeFields,
  ...page,
});
const rename = z.strictObject({
  items: z
    .array(
      z.strictObject({
        id: identifier,
        expected: z.string().describe('Exact old title.'),
        title: z.string().trim().min(1).max(255),
      }),
    )
    .min(1)
    .max(20),
});
const selection = z.strictObject({
  session_id: identifier,
  expected: identifier.nullable(),
  model_id: identifier
    .nullable()
    .describe('Exact selectable ID, or null to inherit the Agent model.'),
});
const trash = z.strictObject({
  session_id: identifier,
  updated_at: z.iso.datetime(),
  has_forks: z.boolean(),
});
const restore = z.strictObject({
  session_id: identifier,
  deleted_at: z.iso.datetime(),
  restore_owner: z
    .boolean()
    .describe('Only true when the user also wants to restore the trashed Agent.'),
});

export async function sessionTarget(
  ctx: ApplicationContext,
  target: string | undefined,
  trashed = false,
  signal?: AbortSignal,
) {
  const id = current(target, ctx.sessionId);
  const {
    items: [session],
  } = await ctx.services.sessions.listForTools({ id, trash: trashed, limit: 1 }, signal);
  if (!session)
    throw new ApplicationToolError('not_found', 'No such visible session in this scope.');
  return session;
}

async function modelChange(
  ctx: ApplicationContext,
  input: z.infer<typeof selection>,
  signal?: AbortSignal,
) {
  const row = await sessionTarget(ctx, input.session_id, false, signal);
  if (row.model !== input.expected) conflict();
  const agent = await ctx.services.agents.getById(row.agentId);
  const to =
    input.model_id === null ? null : await requireModel(ctx, input.model_id, 'chat', agent);
  return {
    session: row.name,
    id: row.id,
    from: row.model,
    to,
    ...(to === null ? { inherits: agent.model } : {}),
    applies_to: 'future_turns',
  };
}

export function createSessionTools(ctx: ApplicationContext) {
  const { services } = ctx;
  return [
    appTool(
      'session_list',
      'List Cherry conversations by title or activity date, including trash via state. Use session_id=current for this turn’s model and saved override. For message text use history_search.',
      listing,
      async (input, signal) => {
        const { from, before, range } = timeRange(input, 'all');
        const isTrash = input.state === 'trash';
        const id = input.session_id && current(input.session_id, ctx.sessionId);
        const result = await services.sessions.listForTools(
          {
            id,
            trash: isTrash,
            agentId: input.agent_id && current(input.agent_id, ctx.agentId),
            query: input.query,
            from,
            before,
            limit: input.limit ?? 10,
            cursor: input.cursor,
          },
          signal,
        );
        const items = result.items.map((row) => ({
          id: row.id,
          agent_id: row.agentId,
          title: row.name,
          model_override: row.model,
          last_activity: new Date(row.lastActivityAt).toISOString(),
          updated_at: new Date(row.updatedAt).toISOString(),
          has_forks: !!row.hasForks,
          deleted_at: row.deletedAt === null ? null : new Date(row.deletedAt).toISOString(),
          restore_owner: row.ownerDeletedAt !== null,
        }));
        if (id === ctx.sessionId && items.length) {
          const agent = await services.agents.getById(ctx.agentId);
          return {
            status: 'ok',
            items,
            turn_model: ctx.model,
            turn_model_source: ctx.modelSource ?? null,
            agent_model: agent.model,
          };
        }
        return { status: 'ok', range, items, next_cursor: result.nextCursor };
      },
      { confirm: (input) => input.session_id !== 'current' || input.state === 'trash' },
    ),
    appTool(
      'session_rename',
      'Rename exact visible sessions after session_list. Supply every old and new title. Batch is atomic.',
      rename,
      async ({ items }, signal) => {
        const changes = items.map((row) => ({ ...row, id: current(row.id, ctx.sessionId) }));
        if (new Set(changes.map((row) => row.id)).size !== changes.length)
          throw new ApplicationToolError('duplicate_session', 'Choose each session only once.');
        const rows = await services.host.renameSessionsForTool(changes, signal);
        return { status: 'ok', items: rows.map((row) => ({ id: row.id, title: row.name })) };
      },
      {
        confirm: ({ items }) => items.length > 1,
        preview: async ({ items }) => ({
          items: await Promise.all(
            items.map(async (item) => {
              const row = await sessionTarget(ctx, item.id);
              if (row.name !== item.expected) conflict();
              return { id: row.id, from: row.name, to: item.title };
            }),
          ),
        }),
      },
    ),
    appTool(
      'session_set_model',
      'Change only one conversation’s model override. Copy expected from session_list.model_override. Does not change this running answer.',
      selection,
      async (input, signal) => {
        const change = await modelChange(ctx, input, signal);
        signal.throwIfAborted();
        const saved = await services.sessions.setModel(change.id, change.to, change.from);
        const model = saved.model ?? null;
        if (model !== change.to) conflict();
        return {
          status: 'ok',
          session_id: change.id,
          model_override: model,
          changed: change.from !== model,
          applies_to: change.applies_to,
        };
      },
      { preview: (input) => modelChange(ctx, input) },
    ),
    appTool(
      'session_trash',
      'Move one idle session to trash after explicit request. Copy updated_at and has_forks from session_list. Active forks become separate conversations.',
      trash,
      async (input, signal) => {
        const row = await sessionTarget(ctx, input.session_id, false, signal);
        if (row.id === ctx.sessionId)
          throw new ApplicationToolError('current_session', 'Cannot trash the executing session.');
        if (row.updatedAt !== Date.parse(input.updated_at) || !!row.hasForks !== input.has_forks)
          conflict();
        await services.host.trashSessionForTool(
          row.id,
          { updatedAt: row.updatedAt, hasForks: !!row.hasForks },
          signal,
        );
        const saved = await sessionTarget(ctx, row.id, true, signal);
        return {
          status: 'ok',
          id: row.id,
          state: 'trash',
          deleted_at: new Date(saved.deletedAt!).toISOString(),
          detached_forks: !!row.hasForks,
        };
      },
      {
        preview: async (input) => {
          const row = await sessionTarget(ctx, input.session_id);
          if (
            row.id === ctx.sessionId ||
            row.updatedAt !== Date.parse(input.updated_at) ||
            !!row.hasForks !== input.has_forks
          )
            conflict();
          return {
            id: row.id,
            title: row.name,
            detach_forks: !!row.hasForks,
            include_owned_tasks: true,
          };
        },
      },
    ),
    appTool(
      'session_restore',
      'Restore a trash entry from session_list. Confirm any linked Agent restoration explicitly.',
      restore,
      async (input, signal) => {
        const row = await sessionTarget(ctx, input.session_id, true, signal);
        if (
          row.deletedAt !== Date.parse(input.deleted_at) ||
          (row.ownerDeletedAt !== null) !== input.restore_owner
        )
          conflict();
        await services.restore('session', row.id, signal, {
          deletedAt: row.deletedAt,
          restoreOwner: input.restore_owner,
        });
        return {
          status: 'ok',
          id: row.id,
          state: 'active',
          restored_agent: input.restore_owner ? row.agentId : null,
        };
      },
      {
        preview: async (input) => {
          const row = await sessionTarget(ctx, input.session_id, true);
          if (
            row.deletedAt !== Date.parse(input.deleted_at) ||
            (row.ownerDeletedAt !== null) !== input.restore_owner
          )
            conflict();
          return {
            id: row.id,
            title: row.name,
            deleted_at: input.deleted_at,
            restore_agent: input.restore_owner ? row.agentId : null,
          };
        },
      },
    ),
  ];
}
