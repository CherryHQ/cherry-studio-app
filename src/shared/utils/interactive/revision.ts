import { splitMarkdownBlocks } from '@cherrystudio/ui/markdown';
import { mergeStatements } from '@openuidev/lang-core';

import type { CardTarget, SavedCardRevision } from '@/shared/data/types/cardRevision';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { programStatements, type Field } from './program';
import { readValidatedStatic } from './validation';

export type CardBlock = CardTarget & { source: string };

export function cardBlocks(parts: readonly { id: string; type: string; text?: string }[]) {
  return parts.flatMap((part) => {
    if (part.type !== 'text' || !part.text || !/openui-lang/i.test(part.text)) return [];
    return splitMarkdownBlocks(part.text, false, { 'openui-lang': true }, 'source').flatMap(
      (block) =>
        block.kind === 'block' && !block.pending
          ? [
              {
                partId: part.id,
                blockKey: block.key,
                source: block.source,
                digest: sha256HexOfText(block.source),
              },
            ]
          : [],
    );
  });
}

export function sameCard(a: CardTarget, b: CardTarget) {
  return a.partId === b.partId && a.blockKey === b.blockKey && a.digest === b.digest;
}

export function compatibleField(before: Field, after: Field) {
  return (
    before.key === after.key &&
    before.control === after.control &&
    before.label === after.label &&
    JSON.stringify(before.bounds) === JSON.stringify(after.bounds) &&
    (before.optionKeys && after.optionKeys
      ? before.optionKeys.length === after.optionKeys.length &&
        before.optionKeys.every(
          (key, i) => after.options?.[after.optionKeys!.indexOf(key)] === before.options?.[i],
        )
      : !before.optionKeys &&
        !after.optionKeys &&
        JSON.stringify(before.options) === JSON.stringify(after.options))
  );
}

// Never let a model's partial program bypass either the static limits or the SDK parser.
export function mergeCard(content: string, patch: string) {
  try {
    const original = readValidatedStatic(content)?.program;
    if (!original) return;
    const changes = programStatements(patch);
    if (!changes.some((change) => original.ids.has(change.id))) return;
    const merged = mergeStatements(content, patch);
    const next = readValidatedStatic(merged)?.program;
    if (!next) return;
    const inherit = next.fields
      .filter(
        (field) =>
          !field.inspection &&
          field.control !== 'TextField' &&
          !changes.some((change) => change.id === field.key) &&
          original.fields.some((prior) => compatibleField(prior, field)),
      )
      .map((field) => field.key);
    return { content: merged, inherit };
  } catch {
    return;
  }
}

export function revisionForBlock(revision: SavedCardRevision | undefined, block: CardTarget) {
  return revision && sameCard(revision.patch, block) && readValidatedStatic(revision.content)
    ? revision
    : undefined;
}
