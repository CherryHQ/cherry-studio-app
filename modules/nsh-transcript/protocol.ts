export type TranscriptAppearance = {
  foreground: string;
  muted: string;
  bubble: string;
  secondary: string;
  primary: string;
  destructive: string;
  success: string;
  fontSize: number;
  lineHeight: number;
  captionSize: number;
  glyphSize: number;
};

export type TranscriptButton = {
  id: string;
  label: string;
  icon:
    | 'copy'
    | 'check'
    | 'volume'
    | 'stop'
    | 'spinner'
    | 'retry'
    | 'at'
    | 'fork'
    | 'edit'
    | 'translate'
    | 'share';
  tone?: 'muted' | 'default' | 'success' | 'primary';
  disabled?: boolean;
  busy?: boolean;
};

export type TranscriptMenuItem = Pick<TranscriptButton, 'id' | 'label' | 'disabled'> & {
  destructive?: boolean;
  group?: string;
};

export type TranscriptValue = string | number | boolean;
export type TranscriptPart = {
  kind:
    | 'file'
    | 'card'
    | 'stack'
    | 'row'
    | 'grid'
    | 'disclosure'
    | 'heading'
    | 'text'
    | 'caption'
    | 'badge'
    | 'metric'
    | 'table'
    | 'progress'
    | 'button'
    | 'switch'
    | 'slider'
    | 'stepper'
    | 'input'
    | 'dateRange'
    | 'number'
    | 'choice'
    | 'tabs';
  label: string;
  children?: string[];
  detail?: string;
  thumbnail?: string;
  value?: TranscriptValue;
  maxLength?: number;
  multiline?: boolean;
  expanded?: boolean;
  min?: number;
  max?: number;
  invalid?: boolean;
  disabled?: boolean;
  multiple?: boolean;
  options?: string[];
  selected?: number[];
  rows?: string[][];
  field?: string;
  increase?: string;
  decrease?: string;
};

export type TranscriptPartUpdate = {
  id: string;
  key: string;
  revision: number;
  part?: TranscriptPart;
};

// Display values only. The host retains the message, resources, tool arguments and callbacks.
export type TranscriptRow = {
  role: 'user' | 'assistant' | 'system';
  text: string;
  pending?: boolean;
  author?: string;
  model?: string;
  time?: string;
  quote?: string;
  files?: string[];
  sections?: (string | { key: string; fallback: string })[];
  steps?: string[];
  status?: string;
  failed?: boolean;
  translation?: string;
  disclaimer?: string;
  buttons?: readonly TranscriptButton[];
  more?: { label: string; items: readonly TranscriptMenuItem[] };
  selection?: { label: string; selected: boolean; disabled: boolean };
};

export type TranscriptUpdate = { id: string; revision: number; row: TranscriptRow };

export type TranscriptSnapshot = Readonly<{
  order: readonly string[];
  appearance?: TranscriptAppearance;
  insets?: { top: number; bottom: number };
  initialMessageId?: string;
  initialOffset?: number;
  enteringMessageId?: string;
}>;

export type TranscriptPacket = {
  windowId: string;
  appearance?: TranscriptAppearance;
  rows?: TranscriptUpdate[];
  parts?: TranscriptPartUpdate[];
  sequence: number;
  insets?: TranscriptSnapshot['insets'];
  order?: readonly string[];
  initialMessageId?: string;
  initialOffset?: number;
  scrollTo?: string;
  followEnd?: true;
};

export type TranscriptEvent =
  | { kind: 'applied'; sequence: number; reached?: string }
  | { kind: 'position'; id: string; offset: number; progress: number; tailVisible: boolean }
  | { kind: 'mounted'; ids: string[] }
  | {
      kind: 'action';
      id: string;
      revision: number;
      action: string;
      part?: string;
      value?: TranscriptValue;
    }
  | { kind: 'older' | 'newer' };

export function parseTranscriptEvent(data: string, windowId: string): TranscriptEvent | undefined {
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(data);
  } catch {
    return;
  }
  if (!event || typeof event !== 'object' || event.windowId !== windowId) return;
  const { kind, id, ids, sequence, offset, progress, tailVisible } = event;
  if (
    kind === 'action' &&
    typeof id === 'string' &&
    typeof event.action === 'string' &&
    typeof event.revision === 'number' &&
    Number.isSafeInteger(event.revision)
  ) {
    const { part, value } = event;
    if (part !== undefined && typeof part !== 'string') return;
    if (
      value !== undefined &&
      typeof value !== 'string' &&
      typeof value !== 'boolean' &&
      !(typeof value === 'number' && Number.isFinite(value))
    )
      return;
    return { kind, id, revision: event.revision, action: event.action, part, value };
  }
  if (kind === 'older' || kind === 'newer') return { kind };
  if (kind === 'mounted' && Array.isArray(ids) && ids.every((key) => typeof key === 'string'))
    return { kind, ids };
  if (kind === 'applied' && typeof sequence === 'number' && Number.isSafeInteger(sequence)) {
    return {
      kind,
      sequence,
      reached: typeof event.reached === 'string' ? event.reached : undefined,
    };
  }
  if (
    kind === 'position' &&
    typeof id === 'string' &&
    typeof offset === 'number' &&
    Number.isFinite(offset) &&
    typeof progress === 'number' &&
    progress >= 0 &&
    progress <= 1 &&
    typeof tailVisible === 'boolean'
  ) {
    return { kind, id, offset, progress, tailVisible };
  }
}
