/** The embedded list only sees row keys and viewport commands. */
export type TranscriptSnapshot = Readonly<{
  order: readonly string[];
  insets?: { top: number; bottom: number };
  initialMessageId?: string;
  initialOffset?: number;
  enteringMessageId?: string;
}>;

export type TranscriptPacket = {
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
  | { kind: 'older' };

export function parseTranscriptEvent(data: string): TranscriptEvent | undefined {
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(data);
  } catch {
    return;
  }
  if (!event || typeof event !== 'object') return;
  const { kind, id, ids, sequence, offset, progress, tailVisible } = event;
  if (kind === 'older') return { kind };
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
