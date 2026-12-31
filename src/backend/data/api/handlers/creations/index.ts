import type { CreationService } from '@/backend/data/services/creation';
import type { CreationSchemas } from '@/shared/data/api/schemas/creations';
import type { HandlersFor } from '@/shared/data/api/types';

// Writes belong to the generation handler, including after the page disappears.
export function createCreationHandlers(service: CreationService): HandlersFor<CreationSchemas> {
  return {
    '/creations': { GET: ({ query }) => service.listByCursor(query) },
    '/creations/:id': { GET: ({ params }) => service.getById(params.id) },
  };
}
