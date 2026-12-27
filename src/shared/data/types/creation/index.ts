import type { FileEntryId } from '../file';

export type CreationKind = 'image' | 'video';

export interface CreationFiles {
  input: FileEntryId[];
  output: FileEntryId[];
}

export interface Creation {
  id: string;
  kind: CreationKind;
  providerId: string;
  modelId: string | null;
  prompt: string;
  files: CreationFiles;
  orderKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreationListQuery {
  kind?: CreationKind;
  providerId?: string;
  limit?: number;
  cursor?: string;
}
