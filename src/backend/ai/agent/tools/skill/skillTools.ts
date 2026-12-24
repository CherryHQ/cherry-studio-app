/**
 * Model-facing Skill tools over one turn's pinned scope.
 *
 * `list_local_skills` and `load_skill` cover automatic selection;
 * `list_skill_files` and `read_skill_file` read package-local resources
 * progressively. Every call is bounded to the scope the Host resolved: the
 * model cannot name another Agent's Skills, another revision, or a path
 * outside the package.
 */

import * as z from 'zod';

import { decodeUtf8, type BuiltInSkillOffer } from '@/backend/services/skills';
import type { AgentUserAnswer } from '@/shared/contracts/agent';
import {
  SKILL_ACTIVE_MAX_CHARACTERS,
  SKILL_ACTIVE_MAX_ENTRIES,
  SKILL_INSTRUCTIONS_MAX_CHARACTERS,
  skillContentHashHex,
} from '@/shared/data/types/skill';
import type { AppLanguage } from '@/shared/utils/languages';

import { skillInstructionSection } from '../../host/skillInstructions';
import type { SkillInstructionBudget, SkillTurnEntry, SkillTurnScope } from '../../host/skillScope';
import type { RuntimeTool, RuntimeToolCall, RuntimeToolResult } from '../../runtime';
import type { AskUserQuestion } from '../askUserQuestionTool';
import {
  lineWindow,
  READ_FILE_DEFAULT_LINE_LIMIT,
  READ_FILE_MAX_LINE_LIMIT,
} from '../readFileTool';
import { toRuntimeInputSchema } from '../runtimeToolSchema';
import { builtInSkillQuestion } from './builtInSkillQuestion';
import { createSkillAdaptationTool, type SkillAdaptationToolOptions } from './skillAdaptationTool';

export const LIST_LOCAL_SKILLS_TOOL_NAME = 'list_local_skills';
export const LOAD_SKILL_TOOL_NAME = 'load_skill';
export const LIST_SKILL_FILES_TOOL_NAME = 'list_skill_files';
export const READ_SKILL_FILE_TOOL_NAME = 'read_skill_file';

export const SKILL_LIST_PAGE_SIZE = 20;
const SKILL_FILE_MAX_BYTES = 1_048_576;

const listInputSchema = z.strictObject({
  include_manual: z
    .boolean()
    .optional()
    .describe(
      'Include manual-only metadata when the user asks for their complete Skill count or list. Defaults to false for automatic discovery; does not authorize loading manual-only instructions.',
    ),
  cursor: z
    .string()
    .optional()
    .describe(
      'Continue the same inventory with its returned nextCursor and include_manual option.',
    ),
});
const skillIdSchema = z
  .string()
  .min(1)
  .describe('skill_id from the Skills catalog or list_local_skills.');
const loadInputSchema = z.strictObject({
  skill_id: skillIdSchema.describe('Skill ID from the Agent catalog or a built-in tool offer.'),
});
const listFilesInputSchema = z.strictObject({
  skill_id: skillIdSchema,
  prefix: z
    .string()
    .max(256)
    .optional()
    .describe('Only paths starting with this package-relative prefix.'),
});
const readFileInputSchema = z.strictObject({
  skill_id: skillIdSchema,
  path: z
    .string()
    .min(1)
    .max(512)
    .describe('Package-relative path from list_skill_files or the Skill instructions.'),
  start_line: z.int().min(1).optional().describe('One-based line to start from. Defaults to 1.'),
  limit: z
    .int()
    .min(1)
    .max(READ_FILE_MAX_LINE_LIMIT)
    .optional()
    .describe(`Maximum lines to return. Defaults to ${READ_FILE_DEFAULT_LINE_LIMIT}.`),
});

type BuiltInConsent = Pick<
  BuiltInSkillOffer,
  'name' | 'id' | 'instructionLength' | 'claim' | 'enable'
> & {
  askUser: AskUserQuestion;
  language: AppLanguage;
  refresh(signal: AbortSignal): Promise<boolean>;
};

function skipSuggestion(answers?: AgentUserAnswer[]): RuntimeToolResult {
  return {
    value: {
      status: 'skipped',
      ...(answers ? { answers } : {}),
      next: 'Continue with the available tools. Do not ask again or change Skill settings.',
    },
    artifacts: [],
  };
}

export type SkillToolsExposure = {
  /** True when the turn has model-invocable Skills or a built-in Skill offer. */
  hasDiscoverableSkills?: boolean;
  /** True when the prompt Skill catalog was truncated and pagination is needed. */
  catalogTruncated?: boolean;
  /** True when at least one Skill is already selected or active in this turn. */
  hasActiveSkills?: boolean;
};

export function createSkillTools(
  scope: SkillTurnScope,
  options: {
    budget?: SkillInstructionBudget;
    explicitSkillIds?: readonly string[];
    adaptation?: SkillAdaptationToolOptions;
    suggestions?: readonly BuiltInConsent[];
    exposure?: SkillToolsExposure;
  } = {},
): RuntimeTool[] {
  const budget: SkillInstructionBudget = options.budget ?? new Map();
  const explicit = new Set(options.explicitSkillIds);
  const loading = new Map<string, Promise<RuntimeToolResult>>();
  const deferListLocal = options.exposure ? !options.exposure.catalogTruncated : undefined;
  const deferLoadSkill = options.exposure ? !options.exposure.hasDiscoverableSkills : undefined;
  const deferSkillFiles = options.exposure ? !options.exposure.hasActiveSkills : undefined;

  function isLoaded(entry: SkillTurnEntry) {
    return budget.get(entry.id)?.contentHash === entry.contentHash;
  }

  function budgetExceeded() {
    return invalid(
      'The active Skill instruction budget is full. Continue with the already loaded Skills.',
    );
  }

  function canReplace(id: string, length: number) {
    if (length > SKILL_INSTRUCTIONS_MAX_CHARACTERS) return false;
    if (!budget.has(id) && budget.size >= SKILL_ACTIVE_MAX_ENTRIES) return false;
    let total = length;
    for (const [key, charge] of budget) {
      if (key !== id) total += charge.characters;
    }
    return total <= SKILL_ACTIVE_MAX_CHARACTERS;
  }

  // Reserve space before consuming the one-time question. Only a successful load pins a revision.
  async function confirmSuggestion(
    offer: BuiltInConsent,
    call: RuntimeToolCall,
  ): Promise<RuntimeToolResult> {
    const length = await offer.instructionLength().catch(() => null);
    call.signal.throwIfAborted();
    if (length === null || budget.has(offer.id)) return skipSuggestion();
    if (!canReplace(offer.id, length)) return budgetExceeded();
    const reservation = { characters: length };
    budget.set(offer.id, reservation);
    try {
      return await askToEnable(offer, call);
    } finally {
      if (budget.get(offer.id) === reservation) budget.delete(offer.id);
    }
  }

  async function askToEnable(
    offer: BuiltInConsent,
    call: RuntimeToolCall,
  ): Promise<RuntimeToolResult> {
    const claimed = await offer.claim(call.signal).catch(() => false);
    call.signal.throwIfAborted();
    if (!claimed) return skipSuggestion();
    const { answers } = await offer.askUser(builtInSkillQuestion(offer.language, offer.name), call);
    call.signal.throwIfAborted();
    const [answer] = answers;
    if (
      answers.length !== 1 ||
      answer.questionId !== offer.name ||
      answer.skipped ||
      answer.text.trim() ||
      answer.selectedOptionIds.length !== 1 ||
      answer.selectedOptionIds[0] !== 'enable'
    )
      return skipSuggestion(answers);
    if (!(await offer.enable(call.signal)))
      return invalid('Skill settings changed. Continue with the available tools.');
    try {
      if (await offer.refresh(call.signal)) {
        const loaded = await loadSkill(offer.id, call.signal);
        if (loaded.instructions) return loaded;
      }
    } catch {
      call.signal.throwIfAborted();
    }
    return invalid(
      'The Skill was enabled but could not load this turn. Continue with the available tools.',
    );
  }

  function activate(
    entry: SkillTurnEntry,
    instructions: string,
    value: RuntimeToolResult['value'] = null,
  ): RuntimeToolResult {
    const characters = [...instructions].length;
    if (!canReplace(entry.id, characters)) return budgetExceeded();
    budget.set(entry.id, { characters, contentHash: entry.contentHash });
    return {
      value,
      instructions: skillInstructionSection(entry, instructions),
      addTools: [LIST_SKILL_FILES_TOOL_NAME, READ_SKILL_FILE_TOOL_NAME],
      artifacts: [],
    };
  }

  function resolve(skillId: string): SkillTurnEntry | RuntimeToolResult {
    const entry = scope.entries.find((entry) => entry.id === skillId);
    return entry && (entry.invocation.modelInvocable || (explicit.has(skillId) && isLoaded(entry)))
      ? entry
      : invalid('This Skill is not available to this Agent in this conversation.');
  }

  async function loadSkill(skillId: string, signal: AbortSignal): Promise<RuntimeToolResult> {
    const entry = resolve(skillId);
    if (!('id' in entry)) return entry;
    signal.throwIfAborted();
    const receipt = {
      status: 'ok',
      ...summarize(entry),
      revision: skillContentHashHex(entry.contentHash).slice(0, 12),
      activation: {
        skillId: entry.id,
        name: entry.name,
        contentHash: entry.contentHash,
        origin: explicit.has(entry.id) ? 'explicit' : 'automatic',
      },
    };
    const instructions = await scope.readInstructions(entry.id);
    signal.throwIfAborted();
    if (scope.entries.find((current) => current.id === entry.id)?.contentHash !== entry.contentHash)
      return invalid('The local Skill changed while reading. Read its current instructions again.');
    if (instructions === null) return invalid('The Skill package could not be read.');
    return activate(entry, instructions, {
      ...receipt,
      alreadyLoaded: isLoaded(entry),
      files: entry.files.filter((path) => path !== 'SKILL.md'),
      instructionsInSystem: true,
    });
  }

  const tools: RuntimeTool[] = [
    {
      ref: { source: 'builtin', capabilityId: LIST_LOCAL_SKILLS_TOOL_NAME },
      providerName: LIST_LOCAL_SKILLS_TOOL_NAME,
      displayName: 'List Skills',
      description:
        'List this Agent’s enabled, bound, readable Skills without keyword filtering. Pass include_manual: true for complete counts/inventory (does not authorize loading manual-only Skills); use list_installed_skills for the app’s full library. Follow nextCursor with the same include_manual until null before reporting completeness or no match.',
      inputSchema: toRuntimeInputSchema(listInputSchema),
      approval: 'auto',
      effect: 'read',
      ...(deferListLocal !== undefined ? { deferred: deferListLocal } : {}),
      async execute({ input }) {
        const parsed = listInputSchema.safeParse(input);
        if (!parsed.success) return invalid(`Invalid input: ${z.prettifyError(parsed.error)}`);
        const modelInvocable = scope.entries.filter((entry) => entry.invocation.modelInvocable);
        const available = parsed.data.include_manual ? scope.entries : modelInvocable;
        const offset = parseCursor(parsed.data.cursor);
        const page = available.slice(offset, offset + SKILL_LIST_PAGE_SIZE);
        const next = offset + page.length;
        return {
          value: {
            total: available.length,
            automaticTotal: modelInvocable.length,
            returned: page.length,
            skills: page.map(summarize),
            nextCursor: next < available.length ? String(next) : null,
          },
          artifacts: [],
        };
      },
    },
    {
      ref: { source: 'builtin', capabilityId: LOAD_SKILL_TOOL_NAME },
      providerName: LOAD_SKILL_TOOL_NAME,
      displayName: 'Read Skill',
      description:
        'Load a matching Skill’s full SKILL.md into system context; returns a receipt with resource paths and exposes list_skill_files/read_skill_file. Call with skill_id from the catalog or built-in offer. Already active Skills need no reload unless recovering missing instructions. Grants no tools or permissions.',
      inputSchema: toRuntimeInputSchema(loadInputSchema),
      approval: 'auto',
      effect: 'read',
      ...(deferLoadSkill !== undefined ? { deferred: deferLoadSkill } : {}),
      async execute(call) {
        const { input, signal } = call;
        const parsed = loadInputSchema.safeParse(input);
        if (!parsed.success) return invalid(`Invalid input: ${z.prettifyError(parsed.error)}`);
        const skillId = parsed.data.skill_id;
        signal.throwIfAborted();
        const pending = loading.get(skillId);
        if (pending) return pending;
        const offer = options.suggestions?.find(({ id }) => id === skillId);
        const load =
          offer && !scope.entries.some(({ id }) => id === skillId)
            ? confirmSuggestion(offer, call)
            : loadSkill(skillId, signal);
        loading.set(skillId, load);
        try {
          return await load;
        } finally {
          loading.delete(skillId);
        }
      },
    },
    {
      ref: { source: 'builtin', capabilityId: LIST_SKILL_FILES_TOOL_NAME },
      providerName: LIST_SKILL_FILES_TOOL_NAME,
      displayName: 'List Skill files',
      description:
        'List references and other files inside a loaded Skill package. Read them with read_skill_file.',
      inputSchema: toRuntimeInputSchema(listFilesInputSchema),
      approval: 'auto',
      effect: 'read',
      ...(deferSkillFiles !== undefined ? { deferred: deferSkillFiles } : {}),
      async execute({ input }) {
        const parsed = listFilesInputSchema.safeParse(input);
        if (!parsed.success) return invalid(`Invalid input: ${z.prettifyError(parsed.error)}`);
        const entry = resolve(parsed.data.skill_id);
        if (!('id' in entry)) return entry;
        if (!isLoaded(entry)) return invalid('Load this Skill before reading its resources.');
        const prefix = parsed.data.prefix ?? '';
        const files = entry.files.filter((path) => path.startsWith(prefix));
        return { value: { skill_id: entry.id, name: entry.name, files }, artifacts: [] };
      },
    },
    {
      ref: { source: 'builtin', capabilityId: READ_SKILL_FILE_TOOL_NAME },
      providerName: READ_SKILL_FILE_TOOL_NAME,
      displayName: 'Read Skill file',
      description:
        'Read a loaded Skill’s package-local text by one-based lines; continue truncation at startLine + lineCount. Binary files return metadata only.',
      inputSchema: toRuntimeInputSchema(readFileInputSchema),
      approval: 'auto',
      effect: 'read',
      ...(deferSkillFiles !== undefined ? { deferred: deferSkillFiles } : {}),
      async execute({ input, signal }): Promise<RuntimeToolResult> {
        const parsed = readFileInputSchema.safeParse(input);
        if (!parsed.success) return invalid(`Invalid input: ${z.prettifyError(parsed.error)}`);
        const entry = resolve(parsed.data.skill_id);
        if (!('id' in entry)) return entry;
        if (!isLoaded(entry)) return invalid('Load this Skill before reading its resources.');
        const { path, start_line = 1, limit = READ_FILE_DEFAULT_LINE_LIMIT } = parsed.data;
        if (!entry.files.includes(path))
          return invalid('The file is not part of this Skill package.');
        signal.throwIfAborted();
        const bytes = await scope.readFile(entry.id, path);
        if (!bytes) return invalid('The Skill file could not be read.');
        if (bytes.byteLength > SKILL_FILE_MAX_BYTES) {
          return {
            value: {
              status: 'error',
              message: 'The file exceeds the readable size limit.',
              path,
              size: bytes.byteLength,
            },
            artifacts: [],
          };
        }
        const text = decodeUtf8(bytes);
        if (text === null) {
          return {
            value: {
              status: 'binary',
              path,
              size: bytes.byteLength,
              message: 'Binary resource; this tool returns metadata only.',
            },
            artifacts: [],
          };
        }
        const window = lineWindow(text, start_line, limit);
        return {
          value: {
            status: 'ok',
            skill_id: entry.id,
            path,
            size: bytes.byteLength,
            startLine: start_line,
            lineCount: window.lineCount,
            totalLines: window.totalLines,
            truncated: window.truncated,
            ...(window.nextOffset !== undefined ? { lineTruncated: true } : {}),
            text: window.text,
          },
          artifacts: [],
        };
      },
    },
  ];
  if (options.adaptation)
    tools.push(
      createSkillAdaptationTool(scope, {
        ...options.adaptation,
        isLoaded: (id) => scope.entries.some((entry) => entry.id === id && isLoaded(entry)),
        canReplace,
        activate,
      }),
    );
  return tools;
}

function summarize(entry: SkillTurnEntry) {
  return {
    skill_id: entry.id,
    name: entry.name,
    description: entry.description,
    invocation: entry.invocation,
  };
}

function parseCursor(cursor: string | undefined): number {
  const value = cursor ? Number.parseInt(cursor, 10) : 0;
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function invalid(message: string): RuntimeToolResult {
  return { value: { status: 'error', message }, artifacts: [] };
}
