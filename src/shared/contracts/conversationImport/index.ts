export const CONVERSATION_SOURCES = {
  deepseek: 'DeepSeek',
  chatgpt: 'ChatGPT',
  claude: 'Claude',
} as const;
export type ConversationSource = keyof typeof CONVERSATION_SOURCES;

export type ConversationImportProgress =
  | {
      phase: 'downloading';
      completed: number;
      total: number | null;
    }
  | {
      phase: 'reading' | 'checking' | 'importing';
      completed: number;
      total: number;
    };

export type ConversationImportSummary = {
  source: ConversationSource;
  files: number;
  unreadableFiles: number;
  duplicateConversations: number;
  conflictingConversations: number;
  omittedParts: number;
  oversizedConversations: number;
  sessions: number;
  messages: number;
  missingAttachments: number;
  /** Conversations that could not be read or converted. */
  skippedConversations: number;
};

export type ConversationImportResult = ConversationImportSummary & { agentId: string };

export type ConversationImportErrorCode =
  | 'mixed-sources'
  | 'manifest'
  | 'conflict'
  | 'invalid'
  | 'unsupported'
  | 'empty'
  | 'too-large'
  | 'disk-space'
  | 'busy'
  | 'invalid-link'
  | 'share-link'
  | 'expired-link'
  | 'download'
  | 'failed';

export class ConversationImportError extends Error {
  readonly reasonCode?:
    | 'missing-directory'
    | 'malformed'
    | 'missing-file'
    | 'too-large'
    | 'read-failed'
    | 'invalid-json'
    | 'schema-invalid'
    | 'no-usable-message'
    | 'rate-limited';

  constructor(
    readonly code: ConversationImportErrorCode,
    options?: ErrorOptions & { reasonCode?: ConversationImportError['reasonCode'] },
  ) {
    super(`Conversation import: ${code}`, options);
    this.name = 'ConversationImportError';
    this.reasonCode = options?.reasonCode;
  }
}

export type ConversationImportOptions = {
  signal: AbortSignal;
  onProgress(progress: ConversationImportProgress): void;
};

export interface ConversationImportSession {
  readonly preview: Readonly<ConversationImportSummary>;
  /** Only the prepared files may be committed. A session can be consumed once. */
  commit(options: ConversationImportOptions): Promise<ConversationImportResult>;
  dispose(): Promise<void>;
}

/** A borrowed picker URI and an optional size hint. The provider may only support streaming. */
export type ConversationImportFile = { uri: string; size?: number };

export interface ConversationImportModule {
  importFromUrl(url: string, options: ConversationImportOptions): Promise<ConversationImportResult>;
  /** Files are borrowed for the duration of preparation. The caller owns picker cleanup. */
  prepareFiles(
    files: readonly ConversationImportFile[],
    options: ConversationImportOptions,
  ): Promise<ConversationImportSession>;
}
