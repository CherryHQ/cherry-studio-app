import * as z from 'zod';

import { sessionTarget } from './sessions';
import {
  type ApplicationContext,
  appTool,
  ApplicationToolError,
  conflict,
  current,
  identifier,
} from './tool';

const read = z
  .strictObject({ session_id: identifier.optional(), agent_id: identifier.optional() })
  .refine((input) => !input.session_id || !input.agent_id, 'Select either a session or an Agent.');
const update = z.strictObject({
  scope: z.enum(['session', 'agent_default']),
  target_id: identifier,
  expected: z.uuid().nullable().describe('Previous folder ID, null if unbound.'),
  folder_id: z.uuid().nullable().describe('Exact ID from library_list_folders, or null to unlink.'),
  expected_updated_at: z.iso
    .datetime()
    .optional()
    .describe('Agent version required for agent_default.'),
});
async function folder(ctx: ApplicationContext, id: string | null) {
  if (!id) return null;
  const row = await ctx.services.files.folder(id);
  return row && row.deletedAt === null
    ? { id, name: row.name, parent_id: row.parentId, available: true }
    : { id, available: false };
}
async function preview(ctx: ApplicationContext, input: z.infer<typeof update>) {
  const agent = input.scope === 'agent_default';
  const id = current(input.target_id, agent ? ctx.agentId : ctx.sessionId);
  const session = agent ? undefined : await sessionTarget(ctx, id);
  const owner = agent ? await ctx.services.agents.getById(id) : undefined;
  if (owner?.isManaged)
    throw new ApplicationToolError(
      'managed_agent',
      'Cannot modify an organization-delivered Agent.',
    );
  if (owner && owner.updatedAt !== input.expected_updated_at) conflict();
  const oldId = owner ? owner.defaultWorkspaceFolderId : (session?.workspaceFolderId ?? null);
  if (oldId !== input.expected) conflict();
  const [from, to] = await Promise.all([folder(ctx, oldId), folder(ctx, input.folder_id)]);
  if (to && !to.available)
    throw new ApplicationToolError('folder_unavailable', 'Choose an active library folder.');
  return {
    target_id: id,
    target_name: owner?.name ?? session?.name ?? id,
    scope: input.scope,
    from,
    to,
    applies_to: agent ? 'new_sessions_without_draft_override' : 'newly_prepared_turns',
    current_turn_changed: false,
    files_moved: false,
  };
}
export function createWorkspaceTools(ctx: ApplicationContext) {
  return [
    appTool(
      'workspace_get',
      'Read current turn folder, saved session binding and Agent default separately. Omit targets for current. Find folders with library_list_folders.',
      read,
      async (input, signal) => {
        const session = input.agent_id
          ? null
          : await sessionTarget(ctx, input.session_id, false, signal);
        const agent = await ctx.services.agents.getById(
          session?.agentId ?? current(input.agent_id, ctx.agentId),
        );
        const [turn, binding, defaultFolder] = await Promise.all([
          folder(ctx, ctx.workspaceFolderId),
          folder(ctx, session?.workspaceFolderId ?? null),
          folder(ctx, agent.defaultWorkspaceFolderId),
        ]);
        return {
          status: 'ok',
          current_turn: turn,
          session: session ? { id: session.id, folder: binding } : null,
          agent: {
            id: agent.id,
            default_folder: defaultFolder,
            updated_at: agent.updatedAt,
            managed: !!agent.isManaged,
          },
        };
      },
      {
        confirm: (input) =>
          !!(
            (input.agent_id && input.agent_id !== 'current') ||
            (input.session_id && input.session_id !== 'current')
          ),
      },
    ),
    appTool(
      'workspace_set',
      'Bind one session or set one Agent’s default for new sessions. Read workspace_get first. Pass current or exact target ID. Null unlinks. Existing files and this turn remain unchanged.',
      update,
      async (input, signal) => {
        const change = await preview(ctx, input);
        signal.throwIfAborted();
        if (input.folder_id === input.expected) return { status: 'ok', ...change, changed: false };
        if (input.scope === 'session') {
          const saved = await ctx.services.files.bindWorkspace(
            change.target_id,
            input.folder_id,
            input.expected,
          );
          if ((saved?.id ?? null) !== input.folder_id) conflict();
        } else {
          const saved = await ctx.services.agents.update(
            change.target_id,
            { defaultWorkspaceFolderId: input.folder_id },
            { expectedUpdatedAt: input.expected_updated_at },
          );
          if (saved.defaultWorkspaceFolderId !== input.folder_id) conflict();
        }
        return { status: 'ok', ...change, changed: true };
      },
      { preview: (input) => preview(ctx, input) },
    ),
  ];
}
