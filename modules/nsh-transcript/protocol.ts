/** Only display data crosses into the reader. Attachment and step indices refer to this message. */
export type TranscriptMetadata = Readonly<{
  inline?: true;
  model?: string;
  time?: string;
  canRetry?: boolean;
  failed?: boolean;
  quote?: string;
  files?: readonly { index: number; label: string; image: boolean; thumbnail?: string }[];
  process?: readonly {
    index: number;
    label: string;
    status?: string;
    reasoning?: boolean;
    preview?: string;
  }[];
  processTitle?: string;
  sources?: string;
  branch?: { index: number; count: number };
  translation?: { title: string; visible: boolean; text: string; feedback?: string };
}>;

export type TranscriptLabels = Readonly<{
  copy: string;
  retry: string;
  regenerate: string;
  more: string;
  quote?: string;
  previous: string;
  next: string;
  previousQuestion: string;
  nextQuestion: string;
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
  assistant: string;
  avatar?: string;
  labels: TranscriptLabels;
  autoCollapse: boolean;
  busy: boolean;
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
  | {
      kind:
        | 'copy'
        | 'retry'
        | 'more'
        | 'previous'
        | 'next'
        | 'sources'
        | 'details'
        | 'translation'
        | 'openQuote';
      id: string;
    }
  | { kind: 'code' | 'quote' | 'link'; id: string; value: string }
  | { kind: 'file' | 'step'; id: string; index: number };

export type TranscriptEvent =
  | TranscriptAction
  | { kind: 'visible'; images: string[]; reasoning: string[] }
  | { kind: 'applied'; sequence: number; reached?: string }
  | { kind: 'position'; id: string; offset: number; progress: number }
  | { kind: 'inline'; ids: string[] }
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
  if (kind === 'inline') {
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
    case 'copy':
    case 'retry':
    case 'more':
    case 'previous':
    case 'next':
    case 'sources':
    case 'details':
    case 'translation':
    case 'openQuote':
      return { kind, id };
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
