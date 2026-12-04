import { useState } from 'react';
import * as z from 'zod';

import type {
  InteractionAction,
  InteractionField,
  InteractionFieldValue,
  InteractionForm,
  InteractionResponse,
} from '@/shared/contracts/interaction';

type FieldDraft = string | boolean | { selected: string[]; text: string };
type FieldError = 'required' | 'invalid';
export type FormSubmission = Extract<InteractionResponse, { kind: 'submit' }>;

const textFormats = {
  email: z.email(),
  uri: z.url(),
  date: z.iso.date(),
  'date-time': z.iso.datetime({ offset: true }),
};

function defaultDraft(field: InteractionField): FieldDraft | undefined {
  if (field.kind === 'select') {
    const value = field.defaultValue;
    const selected = Array.isArray(value) ? value : value === undefined ? [] : [value];
    return { selected: field.multiple ? selected : selected.slice(0, 1), text: '' };
  }
  return typeof field.defaultValue === 'number' ? String(field.defaultValue) : field.defaultValue;
}

function matchesPattern(value: string, pattern: string): boolean {
  try {
    return new RegExp(pattern, 'u').test(value);
  } catch {
    return false;
  }
}

type FieldResult = { value?: InteractionFieldValue; error?: FieldError };

function readField(field: InteractionField, draft: FieldDraft | undefined): FieldResult {
  const empty: FieldResult = field.required ? { error: 'required' } : {};
  const invalid: FieldResult = { error: 'invalid' };
  if (field.kind === 'boolean') return typeof draft === 'boolean' ? { value: draft } : empty;
  if (field.kind === 'select') {
    if (typeof draft !== 'object') return empty;
    const { selected } = draft;
    const text = field.customText && draft.text.trim() ? draft.text : undefined;
    if (!selected.length && !text) return empty;
    if (
      (!field.multiple && selected.length > 1) ||
      selected.some((value) => !field.options.some((option) => option.value === value))
    )
      return invalid;
    // A standalone custom answer is an alternative to the option list.
    if (
      selected.length > 0 &&
      (selected.length < (field.minItems ?? 0) || selected.length > (field.maxItems ?? Infinity))
    )
      return invalid;
    if (field.customText) return { value: { selected, ...(text === undefined ? {} : { text }) } };
    return { value: field.multiple ? selected : selected[0] };
  }
  if (typeof draft !== 'string' || !draft.trim()) return empty;
  if (field.kind === 'text') {
    const length = Array.from(draft).length;
    if (
      length < (field.minLength ?? 0) ||
      length > (field.maxLength ?? Infinity) ||
      (field.pattern !== undefined && !matchesPattern(draft, field.pattern)) ||
      (field.format && !textFormats[field.format].safeParse(draft).success)
    )
      return invalid;
    return { value: draft };
  }

  const value = Number(draft);
  if (
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(draft.trim()) ||
    !Number.isFinite(value) ||
    (field.kind === 'integer' && !Number.isInteger(value)) ||
    value < (field.minimum ?? -Infinity) ||
    value > (field.maximum ?? Infinity)
  )
    return invalid;
  return { value };
}

export function useRemoteInteractionForm(form: InteractionForm) {
  const fields = form.fields ?? [];
  const [drafts, setDrafts] = useState(
    () => new Map(fields.map((field) => [field.id, defaultDraft(field)])),
  );
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [errors, setErrors] = useState<ReadonlyMap<string, FieldError>>(() => new Map());
  const [stepIndex, setStepIndex] = useState(0);

  const steps = form.presentation === 'stepper' && form.steps?.length ? form.steps : undefined;
  const step = steps?.[stepIndex];
  const visibleFields =
    steps && step
      ? [
          ...step.fieldIds.flatMap((id) => fields.filter((field) => field.id === id)),
          ...(stepIndex === steps.length - 1
            ? fields.filter((field) => !steps.some(({ fieldIds }) => fieldIds.includes(field.id)))
            : []),
        ]
      : fields;

  function updateDraft(id: string, update: (draft: FieldDraft | undefined) => FieldDraft) {
    setDrafts((current) => new Map(current).set(id, update(current.get(id))));
    setErrors((current) => {
      if (!current.has(id)) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }

  function setValue(id: string, value: string | boolean) {
    updateDraft(id, () => value);
  }

  function select(field: Extract<InteractionField, { kind: 'select' }>, value: string) {
    updateDraft(field.id, (draft) => {
      const current = typeof draft === 'object' ? draft.selected : [];
      const selected = current.includes(value)
        ? current.filter((item) => item !== value)
        : field.multiple
          ? [...current, value]
          : [value];
      return {
        selected,
        text: field.customText?.mode === 'note' && typeof draft === 'object' ? draft.text : '',
      };
    });
  }

  function setCustomText(field: Extract<InteractionField, { kind: 'select' }>, text: string) {
    updateDraft(field.id, (draft) => ({
      text,
      selected:
        typeof draft === 'object' && (field.customText?.mode === 'note' || !text.trim())
          ? draft.selected
          : [],
    }));
  }

  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function navigate(index: number) {
    if (steps && index >= 0 && index < steps.length) setStepIndex(index);
  }

  function submission(action: InteractionAction): FormSubmission | undefined {
    const values: [string, InteractionFieldValue][] = [];
    const issues = new Map<string, FieldError>();
    for (const field of fields) {
      const result = readField(field, drafts.get(field.id));
      if (result.value !== undefined) values.push([field.id, result.value]);
      if (result.error && action.submitMode === 'validate-required')
        issues.set(field.id, result.error);
    }
    setErrors(issues);
    if (issues.size) {
      const firstStep = steps?.findIndex(({ fieldIds }) => fieldIds.some((id) => issues.has(id)));
      if (steps)
        setStepIndex(firstStep !== undefined && firstStep >= 0 ? firstStep : steps.length - 1);
      setExpanded((current) => new Set([...current, ...issues.keys()]));
      return undefined;
    }
    return {
      kind: 'submit',
      actionId: action.id,
      ...(values.length ? { values: Object.fromEntries(values) } : {}),
    };
  }

  return {
    drafts,
    errors,
    expanded,
    navigate,
    select,
    setCustomText,
    setValue,
    step,
    stepIndex,
    stepCount: steps?.length ?? 0,
    submission,
    toggle,
    visibleFields,
  };
}
