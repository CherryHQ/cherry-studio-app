import type { CreationService } from '@/backend/data/services/creation';
import type { CreationSchemas } from '@/shared/data/api/schemas/creations';
import type { HandlersFor } from '@/shared/data/api/types';

// Only the generation handler can publish receipts. The user can remove a finished video from history.
export function createCreationHandlers(service: CreationService): HandlersFor<CreationSchemas> {
  return {
    '/creations': { GET: ({ query }) => service.listByCursor(query) },
    '/creations/:id': {
      GET: ({ params }) => service.getById(params.id),
      DELETE: ({ params }) => service.deleteVideo(params.id),
    },
  };
}
