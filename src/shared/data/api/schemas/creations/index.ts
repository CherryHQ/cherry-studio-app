import type { CursorPaginationResponse } from '@/shared/data/api/types';
import type { Creation, CreationListQuery } from '@/shared/data/types/creation';

export type CreationSchemas = {
  '/creations': {
    GET: { query?: CreationListQuery; response: CursorPaginationResponse<Creation> };
  };
  '/creations/:id': {
    GET: { params: { id: string }; response: Creation | null };
    DELETE: { params: { id: string }; response: undefined };
  };
};
