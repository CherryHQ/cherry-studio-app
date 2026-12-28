import type { JsonValue } from '@/shared/contracts/agent';

export type InteractionActionLabelKey =
  | 'allow'
  | 'allow_once'
  | 'allow_session'
  | 'allow_always'
  | 'allow_always_target'
  | 'allow_always_host'
  | 'deny'
  | 'deny_always'
  | 'deny_always_host'
  | 'cancel'
  | 'submit'
  | 'discuss'
  | 'skip-interview'
  | 'accept'
  | 'decline';

export type InteractionNotice = {
  tone: 'info' | 'warning' | 'danger';
  text: string;
  actionId?: string;
};

export type InteractionBlock = { title?: string } & (
  | { kind: 'text' | 'markdown'; text: string }
  | { kind: 'code'; text: string; language?: string }
  | { kind: 'json'; value: JsonValue }
  | { kind: 'kv'; entries: { label: string; value: string }[] }
);

export type InteractionField = {
  id: string;
  label: string;
  description?: string;
  required?: boolean;
} & (
  | {
      kind: 'text';
      collapsible?: boolean;
      multiline?: boolean;
      minLength?: number;
      maxLength?: number;
      pattern?: string;
      format?: 'email' | 'uri' | 'date' | 'date-time';
      defaultValue?: string;
    }
  | { kind: 'number' | 'integer'; minimum?: number; maximum?: number; defaultValue?: number }
  | { kind: 'boolean'; defaultValue?: boolean }
  | {
      kind: 'select';
      multiple: boolean;
      options: { value: string; label: string; description?: string }[];
      customText?: { mode: 'fallback' | 'note' };
      minItems?: number;
      maxItems?: number;
      defaultValue?: string | string[];
    }
);

export type InteractionAction = {
  id: string;
  label: string;
  labelKey?: InteractionActionLabelKey;
  labelParams?: Record<string, string>;
  description?: string;
  tone: 'primary' | 'secondary' | 'destructive';
  submitMode: 'always' | 'validate-required';
  isDismiss?: boolean;
};

export type InteractionForm = {
  version: 1;
  formType: string;
  title: string;
  subtitle?: string;
  presentation?: 'sheet' | 'stepper';
  steps?: { id: string; title?: string; fieldIds: string[] }[];
  notices?: InteractionNotice[];
  blocks?: InteractionBlock[];
  fields?: InteractionField[];
  actions: InteractionAction[];
  dismissActionId?: string;
};

export type InteractionFieldValue =
  | string
  | number
  | boolean
  | string[]
  | { selected: string[]; text?: string };

/** Product interaction values; source adapters own wire and runtime translation. */
export type InteractionResponse =
  | { kind: 'approve'; rememberForSession?: true }
  | { kind: 'deny'; reason?: string }
  | { kind: 'answer'; answers: Record<string, string> }
  | { kind: 'submit'; actionId: string; values?: Record<string, InteractionFieldValue> };
export type InteractionQuestion = {
  question: string;
  header?: string;
  multiple: boolean;
  options: readonly { label: string; description?: string }[];
};
