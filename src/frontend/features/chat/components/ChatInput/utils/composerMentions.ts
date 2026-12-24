import type { MessageQuote } from '@/shared/contracts/agent';
import type { TextReferenceFields } from '@/shared/contracts/agent/textReferences';
import type { AgentMode } from '@/shared/data/types/agent';

import { readQuoteMentions } from '../../../quotes/quoteMentions';
import { readPluginMentions } from './pluginMentions';
import { readSelectionMentions } from './selectionMentions';
import { readSkillMentions } from './skillMentions';
import { readSshMentions } from './sshMentions';

export type ComposerPreSshMentions = {
  readonly pluginReferences: ReturnType<typeof readPluginMentions>['pluginReferences'];
  readonly skillReferences: ReturnType<typeof readSkillMentions>['skillReferences'];
  readonly skills: ReturnType<typeof readSkillMentions>['skills'];
  readonly skillAction: ReturnType<typeof readSkillMentions>['skillAction'];
  readonly sshMentions: ReturnType<typeof readSshMentions>;
};

export type FinalizedComposerMentions = {
  readonly text: string;
  readonly quotes: MessageQuote[];
  readonly references: TextReferenceFields;
};

/**
 * First ordered mention pass before async SSH target preparation:
 * plugin mentions → skill mentions (adjusting plugin offsets) → SSH mentions.
 */
export function parseComposerPreSshMentions(text: string, mode: AgentMode): ComposerPreSshMentions {
  const plugins = mode === 'standard' ? readPluginMentions(text) : { pluginReferences: [], text };
  // Skill parsing adjusts plugin offsets after removing the remaining link syntax.
  const {
    skills,
    skillAction,
    skillReferences,
    pluginReferences,
    text: prompt,
  } = mode === 'standard'
    ? readSkillMentions(plugins.text, plugins.pluginReferences)
    : { skills: [], skillAction: undefined, skillReferences: [], pluginReferences: [], text };
  const sshMentions = readSshMentions(prompt);
  return { pluginReferences, skillReferences, skills, skillAction, sshMentions };
}

/**
 * Final ordered mention pass after SSH target verification:
 * selection mentions → quote mentions, composing UTF-16 offset shifts in order.
 */
export function finalizeComposerMentions(
  preSsh: ComposerPreSshMentions,
  rawQuotes?: readonly MessageQuote[],
): FinalizedComposerMentions {
  // Selection chips come from Office previews in any mode; their parsing shifts earlier offsets.
  const selections = readSelectionMentions(preSsh.sshMentions.text);
  const quoted = readQuoteMentions(selections.text, rawQuotes);
  const shiftEarlier = <T extends { offset: number }>(references: readonly T[]): T[] =>
    references.map((reference) => ({
      ...reference,
      offset: quoted.shift(selections.shift(preSsh.sshMentions.shift(reference.offset))),
    }));
  return {
    text: quoted.text,
    quotes: quoted.quotes,
    references: {
      pluginReferences: shiftEarlier(preSsh.pluginReferences),
      skillReferences: shiftEarlier(preSsh.skillReferences),
      selectionReferences: selections.selectionReferences.map((reference) => ({
        ...reference,
        offset: quoted.shift(reference.offset),
      })),
      sshReferences: preSsh.sshMentions.sshReferences.map((reference) => ({
        ...reference,
        offset: quoted.shift(selections.shift(reference.offset)),
      })),
    },
  };
}
