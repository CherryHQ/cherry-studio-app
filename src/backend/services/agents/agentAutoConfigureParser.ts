import * as z from 'zod';

import type {
  AgentAutoConfigureCatalogItem,
  AgentAutoConfigureCatalogs,
  AgentAutoConfigureDraft,
  AgentAutoConfigureInput,
  AgentAutoConfigureProgress,
} from '@/shared/contracts/agentAutoConfigure';
import {
  AgentModeSchema,
  AgentToolApprovalModeSchema,
  DEFAULT_AGENT_MODE,
  DEFAULT_AGENT_TOOL_APPROVAL_MODE,
} from '@/shared/data/types/agent';

/**
 * Instructs the utility model to produce a single ordered JSON object so
 * {@link readAgentAutoConfigureProgress} can stream progress step-by-step.
 */
export const AGENT_AUTO_CONFIG_SYSTEM_PROMPT = [
  'You configure a new AI agent in Cherry Studio from the name the user gave and, when given, the purpose they describe.',
  'Reply with exactly one JSON object and nothing else — no Markdown, no code fences, no commentary.',
  '',
  'Fields:',
  '- "description": one short sentence telling the user what this agent does.',
  '- "instructions": a complete system prompt in Markdown covering role, goals, working style, and boundaries.',
  '- "mode": "standard", "minimal", or "pure". Prefer "standard" unless the purpose explicitly calls for lightweight chat without external tools or skills ("minimal"), or explicitly asks for a raw/zero-app-prompt model-native setup ("pure").',
  '- "toolApprovalMode": either "auto" or "default". Prefer "auto" for smooth mobile interaction; use "default" when actions require cautious confirmation.',
  '- "mcpServerIds": ids of listed MCP servers that clearly help with the purpose, otherwise [].',
  '- "skillIds": ids of listed skills that clearly help with the purpose, otherwise [].',
  '',
  'Rules:',
  '- Write the fields in the exact order listed above.',
  '- Only use ids that appear in the provided lists; never invent ids.',
  '- When the purpose is (none), infer the role from the agent name.',
  '- Write "description" and "instructions" in the same language as the purpose, or as the name when there is no purpose.',
].join('\n');

const NONE = '(none)';

function formatCatalog(items: readonly AgentAutoConfigureCatalogItem[]): string {
  if (items.length === 0) return NONE;
  return items
    .map((item) => `- ${item.id}: ${item.name}${item.description ? ` — ${item.description}` : ''}`)
    .join('\n');
}

/** Formats user prompt content for the agent auto-configure utility model call. */
export function buildAgentAutoConfigureUserContent(input: AgentAutoConfigureInput): string {
  const purpose = input.purpose?.trim() || NONE;
  return [
    `Name: ${input.name.trim()}`,
    `Purpose: ${purpose}`,
    `MCP servers:\n${formatCatalog(input.catalogs.mcpServers)}`,
    `Skills:\n${formatCatalog(input.catalogs.skills)}`,
  ].join('\n\n');
}

const IdListSchema = z.array(z.string()).catch([]);

const DraftSchema = z.object({
  description: z.string().catch(''),
  instructions: z.string().catch(''),
  mode: z.string().optional(),
  toolApprovalMode: z.string().optional(),
  mcpServerIds: IdListSchema,
  skillIds: IdListSchema,
});

function extractJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

function keepKnown(
  ids: readonly string[],
  catalog: readonly AgentAutoConfigureCatalogItem[],
): string[] {
  const known = new Set(catalog.map((item) => item.id));
  return Array.from(new Set(ids.filter((id) => known.has(id))));
}

/**
 * Validates and normalizes the completed JSON output from {@link AGENT_AUTO_CONFIG_SYSTEM_PROMPT}.
 * Returns `null` when no usable JSON object or non-empty `instructions` can be parsed.
 */
export function parseAgentAutoConfigureDraft(
  text: string,
  catalogs: AgentAutoConfigureCatalogs,
): AgentAutoConfigureDraft | null {
  const parsed = DraftSchema.safeParse(extractJsonObject(text));
  if (!parsed.success) return null;

  const raw = parsed.data;
  const instructions = raw.instructions.trim();
  if (!instructions) return null;

  const modeResult = AgentModeSchema.safeParse(raw.mode);
  const mode = modeResult.success ? modeResult.data : DEFAULT_AGENT_MODE;

  const approvalResult = AgentToolApprovalModeSchema.safeParse(raw.toolApprovalMode);
  const toolApprovalMode = approvalResult.success
    ? approvalResult.data
    : DEFAULT_AGENT_TOOL_APPROVAL_MODE;

  const isStandard = mode === 'standard';

  return {
    description: raw.description.trim(),
    instructions,
    mode,
    toolApprovalMode,
    mcpServerIds: isStandard ? keepKnown(raw.mcpServerIds, catalogs.mcpServers) : [],
    skillIds: isStandard ? keepKnown(raw.skillIds, catalogs.skills) : [],
  };
}

const keyPattern = (key: string, opener: string) => new RegExp(`"${key}"\\s*:\\s*${opener}`);

function readStringValue(
  text: string,
  key: string,
): { value: string; closed: boolean } | undefined {
  const match = keyPattern(key, '"').exec(text);
  if (!match) return undefined;
  const start = match.index + match[0].length;
  let end = start;
  while (end < text.length && text[end] !== '"') {
    end += text[end] === '\\' ? 2 : 1;
  }
  const closed = end < text.length;
  const raw = text.slice(start, Math.min(end, text.length));
  for (let cut = 0; cut <= 5 && cut <= raw.length; cut++) {
    try {
      return { value: JSON.parse(`"${raw.slice(0, raw.length - cut)}"`) as string, closed };
    } catch {
      // Trim trailing incomplete escape sequence (e.g. `\`, `\u00`) until prefix parses.
    }
  }
  return { value: raw, closed };
}

function readStringArray(
  text: string,
  key: string,
): { items: string[]; closed: boolean } | undefined {
  const match = keyPattern(key, '\\[').exec(text);
  if (!match) return undefined;
  const rest = text.slice(match.index + match[0].length);
  const close = rest.indexOf(']');
  const body = close < 0 ? rest : rest.slice(0, close);
  const items = [...body.matchAll(/"((?:\\.|[^"\\])*)"/g)].map(([, item]) => {
    try {
      return JSON.parse(`"${item}"`) as string;
    } catch {
      return item;
    }
  });
  return { items, closed: close >= 0 };
}

/** Extracts incremental progress from a streaming JSON reply before completion. */
export function readAgentAutoConfigureProgress(text: string): AgentAutoConfigureProgress {
  const instructions = readStringValue(text, 'instructions');
  const modeRaw = readStringValue(text, 'mode');
  const approvalRaw = readStringValue(text, 'toolApprovalMode');
  const mcp = readStringArray(text, 'mcpServerIds');
  const skills = readStringArray(text, 'skillIds');

  const modeParsed = modeRaw?.closed ? AgentModeSchema.safeParse(modeRaw.value) : undefined;
  const approvalParsed = approvalRaw?.closed
    ? AgentToolApprovalModeSchema.safeParse(approvalRaw.value)
    : undefined;

  const toolsDone = Boolean(mcp?.closed || skills);

  return {
    prompt: instructions?.value ?? '',
    promptDone: instructions?.closed ?? false,
    tools: {
      done: toolsDone,
      mcpServerIds: mcp?.items ?? [],
      ...(modeParsed?.success ? { mode: modeParsed.data } : {}),
      ...(approvalParsed?.success ? { toolApprovalMode: approvalParsed.data } : {}),
    },
    skills: {
      done: skills?.closed ?? false,
      skillIds: skills?.items ?? [],
    },
  };
}
