import type { Model } from '@/shared/data/types/model';

export type ProviderModelIdDisplay = 'hidden' | 'distinct' | 'always';

export function normalizeModelDisplayKey(value: string): string {
  return value.trim().toLocaleLowerCase();
}

export function getDuplicateModelNames(
  models: readonly Pick<Model, 'name'>[],
): ReadonlySet<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();

  for (const model of models) {
    const key = normalizeModelDisplayKey(model.name);
    if (!key) continue;
    if (seen.has(key)) {
      duplicates.add(key);
    } else {
      seen.add(key);
    }
  }

  return duplicates;
}

export function getProviderModelIdDisplay(
  model: Pick<Model, 'name'>,
  duplicateNames: ReadonlySet<string>,
): Exclude<ProviderModelIdDisplay, 'hidden'> {
  return duplicateNames.has(normalizeModelDisplayKey(model.name)) ? 'always' : 'distinct';
}

export function resolveDisplayedProviderModelId(
  model: Pick<Model, 'modelId' | 'name'>,
  mode: ProviderModelIdDisplay,
): string | undefined {
  if (mode === 'hidden') return undefined;
  const trimmedModelId = model.modelId.trim();
  if (!trimmedModelId) return undefined;
  if (mode === 'always') return trimmedModelId;
  return normalizeModelDisplayKey(model.name) === normalizeModelDisplayKey(trimmedModelId)
    ? undefined
    : trimmedModelId;
}
