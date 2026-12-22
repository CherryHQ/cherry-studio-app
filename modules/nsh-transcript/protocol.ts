/** Only display data crosses into the reader. Attachment and step indices refer to this message. */
export type TranscriptMetadata = Readonly<{
  inline?: true;
  time?: string;
  failed?: boolean;
  files?: readonly { index: number; label: string; image: boolean; thumbnail?: string }[];
  process?: readonly {
    index: number;
    label: string;
    status?: string;
    reasoning?: boolean;
    preview?: string;
  }[];
  processTitle?: string;
  processExpanded?: boolean;
  sources?: string;
}>;

export type TranscriptLabels = Readonly<{ copy: string; quote?: string }>;

export type TranscriptButton = Readonly<{
  id: string;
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
    | 'share'
    | 'more';
  label: string;
  tone?: 'muted' | 'default' | 'success' | 'primary';
  disabled?: boolean;
  busy?: boolean;
}>;

export type TranscriptToolbar = Readonly<{
  buttons: readonly TranscriptButton[];
  usage?: { accessibilityLabel: string; candidates: readonly string[] };
  translation?: boolean;
}>;

/** The complete data contract with the bundled reader. Never send session or tool objects. */
export type TranscriptRow = Readonly<{
  id: string;
  role: 'user' | 'assistant';
  text: string;
  pending: boolean;
  status?: string;
  details: boolean;
  footer?: string;
  toolbar?: TranscriptToolbar;
  meta?: TranscriptMetadata;
}>;

export type TranscriptAppearance = Readonly<{
  background: string;
  foreground: string;
  muted: string;
  destructive: string;
  bubble: string;
  secondary: string;
  link: string;
  fontSize: number;
  lineHeight: number;
  captionSize: number;
  primary: string;
  success: string;
  actionSize: number;
  actionHitSlop: number;
  actionPadding: number;
  rowPadding: number;
  assistantPadding: number;
  userPadding: number;
  authorSize: number;
  labels: TranscriptLabels;
  showDetails: string;
  scrollToBottom: string;
}>;

export type TranscriptSnapshot = Readonly<{
  rows: readonly TranscriptRow[];
  appearance: TranscriptAppearance;
  initialMessageId?: string;
  initialOffset?: number;
  enteringMessageId?: string;
}>;

export type TranscriptPacket = {
  sequence: number;
  appearance?: TranscriptAppearance;
  order?: string[];
  initialMessageId?: string;
  initialOffset?: number;
  scrollTo?: string;
  followSend?: true;
  changes: (TranscriptRow & { append?: true; keepMeta?: true })[];
};

export type TranscriptAction =
  | { kind: 'sources' | 'details'; id: string }
  | { kind: 'code' | 'quote' | 'link'; id: string; value: string }
  | { kind: 'file' | 'step'; id: string; index: number };

export type TranscriptEvent =
  | TranscriptAction
  | { kind: 'visible'; images: string[]; reasoning: string[] }
  | { kind: 'applied'; sequence: number; reached?: string }
  | { kind: 'position'; id: string; offset: number; progress: number }
  | { kind: 'mounted'; ids: string[] }
  | { kind: 'toolbar'; id: string; value: string }
  | { kind: 'older' };

/** Treat the view as an event source, never as the authority for a file, branch, URL or action. */
export function parseTranscriptEvent(data: string): TranscriptEvent | undefined {
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(data);
  } catch {
    return;
  }
  if (!event || typeof event !== 'object') return;
  const { kind, id, sequence, offset, progress, index, value } = event;
  if (kind === 'older') return { kind };
  if (kind === 'mounted') {
    const { ids } = event;
    if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) return { kind, ids };
    return;
  }
  if (kind === 'visible') {
    const { images, reasoning } = event;
    if (
      Array.isArray(images) &&
      images.every((id) => typeof id === 'string') &&
      Array.isArray(reasoning) &&
      reasoning.every((id) => typeof id === 'string')
    )
      return { kind, images, reasoning };
    return;
  }
  if (kind === 'applied' && typeof sequence === 'number' && Number.isSafeInteger(sequence)) {
    return {
      kind,
      sequence,
      reached: typeof event.reached === 'string' ? event.reached : undefined,
    };
  }
  if (typeof id !== 'string') return;
  switch (kind) {
    case 'position':
      if (
        typeof offset === 'number' &&
        Number.isFinite(offset) &&
        typeof progress === 'number' &&
        progress >= 0 &&
        progress <= 1
      ) {
        return { kind, id, offset, progress };
      }
      break;
    case 'sources':
    case 'details':
      return { kind, id };
    case 'toolbar':
    case 'quote':
    case 'code':
    case 'link':
      if (typeof value === 'string' && value) return { kind, id, value };
      break;
    case 'file':
    case 'step':
      if (typeof index === 'number' && Number.isSafeInteger(index) && index >= 0)
        return { kind, id, index };
  }
}
