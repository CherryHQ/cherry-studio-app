import type MarkdownIt from 'markdown-it';

import type { AgentInputPart, AgentSubmitMessageInput } from '@/shared/contracts/agent';
import { replaceInlineTextRanges } from '@/shared/utils/replaceInlineTextRanges';

import type { AgentDefinition } from './agentDefinitions';

// A direct opt-out can narrow this turn. A topic, chart request or tool name
// alone says nothing about whether the user also needs a lookup or calculation.
function noTools(clause: string) {
  return (
    /^[请請]?(?:不要|[别別]|勿|禁止|[无無]需|不)(?:使用|[调調]用|用)(?:任何)?工具$/u.test(clause) ||
    /^(?:please )?(?:no tools|(?:do not|don['’]t) (?:use|call) (?:any )?tools|without (?:using )?(?:any )?tools)$/iu.test(
      clause,
    )
  );
}

function hasDirective(text: string) {
  if (!/(工具|tools)/iu.test(text)) return false;
  const request = text
    .trim()
    .replace(/[。.!！;；]+$/u, '')
    .trimEnd();
  // Keep a question mark attached to the opening clause ("No tools?").
  // A question can still be followed by a separate closing instruction.
  const first = request.split(/[。.!！;；,，\n]/u, 1)[0].trimEnd();
  const last =
    request
      .split(/[。！？.!?;；,，\n]/u)
      .at(-1)
      ?.trimStart() ?? '';
  return (
    noTools(first) ||
    noTools(last) ||
    /^(?:please )?(?:plot|draw|answer|reply|respond) .*without (?:using )?(?:any )?tools$/iu.test(
      last,
    )
  );
}

let parser: InstanceType<typeof MarkdownIt> | undefined;

function declinesTools(part: AgentInputPart) {
  if (part.type !== 'text' || !hasDirective(part.text)) return false;
  const references = [
    ...(part.quotes ?? []).flatMap(({ reference }) => reference ?? []),
    ...(part.pluginReferences ?? []),
    ...(part.skillReferences ?? []),
    ...(part.selectionReferences ?? []),
    ...(part.sshReferences ?? []),
  ];
  const text = replaceInlineTextRanges(
    part.text,
    references
      .sort((a, b) => a.offset - b.offset)
      .map(({ offset, label }) => ({
        start: offset,
        end: offset + label.length,
        replacement: '…',
      })),
  );
  // Inspect only top-level prose, before attachment and quote expansion.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- parse Markdown only for an opt-out candidate
  parser ??= new (require('markdown-it') as typeof MarkdownIt)({ html: true, linkify: false });
  return parser
    .parse(text, {})
    .some((token) => token.type === 'inline' && token.level === 1 && hasDirective(token.content));
}

export function requestsToolFreeReply(
  agent: AgentDefinition,
  input: Pick<AgentSubmitMessageInput, 'parts' | 'skillIds' | 'skillAction'>,
  delegated?: boolean,
) {
  return (
    agent.mode === 'standard' &&
    !delegated &&
    !input.skillAction &&
    !input.skillIds?.length &&
    input.parts.some(declinesTools)
  );
}
