import type { ParamValues } from '@cherrystudio/provider-registry';
import type {
  TranscriptListOptions,
  TranscriptListHandle,
  TranscriptVisibleRow,
  TranscriptVisibleRowSnapshot,
} from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';

import type { CitationSource } from '@/frontend/utils/messageCitations';
import type { FileAttachmentReport } from '@/shared/contracts/fileAttachment';
import type { MessageUsageSummary } from '@/shared/contracts/messageUsage';
import type { CherryMessagePart, MessageStats, MessageStatus } from '@/shared/data/types/message';
import type { MessageTranslations } from '@/shared/data/types/messageTranslation';
import type { Model } from '@/shared/data/types/model';

export type MessageListItem = Readonly<{
  /** Local Agent origin for on-demand reasoning reads; remote parts already own their text. */
  agentSessionId?: string;
  /** Source-issued message revision; derived reading aids cannot cross revisions. */
  revision?: string;
  /** Timeline position; synthetic rows inherit the adjacent persisted timestamp. */
  createdAt?: string;
  data: Readonly<{
    /** Stable render identities aligned one-to-one with `parts` when the source provides them. */
    partKeys?: readonly string[];
    attachmentReports?: Readonly<Record<string, FileAttachmentReport>>;
    parts?: readonly CherryMessagePart[];
    citationSources?: readonly CitationSource[];
    translations?: MessageTranslations;
    cardRevision?: import('@/shared/data/types/cardRevision').SavedCardRevision | null;
  }>;
  id: string;
  /** Files a pending reply waits on while the send prepares them, such as scanned PDFs. */
  inputFileEntryIds?: readonly string[];
  /** Image request settings captured by this message, independent of the current model. */
  imageGeneration?: Readonly<{ paramValues: ParamValues }>;
  /** Model identity captured by this message's immutable inference snapshot. */
  model?: Readonly<Pick<Model, 'id' | 'modelId' | 'name' | 'providerId'>>;
  /** Candidate model display name when Auto mode is switching before the first token. */
  switchingModelName?: string;
  /**
   * The answers to this answer's question, oldest first and including this
   * answer, when there is more than one.
   */
  branch?: Readonly<{
    /** Shared by the answers to one question, so switching updates their row in place. */
    key: string;
    siblings: readonly Readonly<{ id: string; status: MessageStatus; modelId: string | null }>[];
  }>;
  /**
   * The questions that are alternatives at this message's branch point, oldest
   * first and including this question, when editing created a sibling.
   */
  questionBranch?: Readonly<{
    siblings: readonly string[];
  }>;
  role: 'assistant' | 'system' | 'user';
  /** Feature-owned timeline event synthesized beside persisted messages. */
  systemEvent?: Readonly<{
    type: 'fork-origin';
    sourceSessionId: string;
  }>;
  /** Message-owned runtime timing and materialized provider statistics. */
  stats?: MessageStats;
  usage?: MessageUsageSummary;
  /** Display name of the model when the source provides a label without local model identity. */
  modelName?: string;
  status: MessageStatus;
  /**
   * Correlation id shared by a submission's rows. Row actions that operate on
   * the whole exchange need it; synthetic and not-yet-reserved rows have none.
   */
  turnId?: string;
}>;

export type MessageListProps = TranscriptListOptions & {
  messages: readonly MessageListItem[];
  renderMessage: MessageRenderer;
};

export type MessageListVisibleRow = TranscriptVisibleRow;
export type MessageListVisibleRowSnapshot = TranscriptVisibleRowSnapshot;
export type MessageListHandle = TranscriptListHandle;

export type MessageRenderer = (message: MessageListItem) => ReactNode;
