import type { ResourceScopeCoordinator } from '@/backend/core/resources/ResourceScopeCoordinator';
import type { DbService } from '@/backend/data/db/DbService';
import { createPaintingsModule } from '@/backend/services/paintings';

import type { BackendServices } from '../../backendServices';
import { trackStorageWrite } from '../trackStorageWrite';

export function composePaintings(
  services: BackendServices,
  infrastructure: { dbService: DbService; resourceScopes: ResourceScopeCoordinator },
  paintingStorageWrites: Set<Promise<unknown>>,
) {
  const { dbService } = infrastructure;
  return createPaintingsModule({
    get scopes() {
      return infrastructure.resourceScopes;
    },
    db: {
      withWriteTx: (fn) => trackStorageWrite(paintingStorageWrites, dbService.withWriteTx(fn)),
    },
    files: services.fileContent,
    jobs: {
      cancelGenerate: async (jobId) => {
        await services.jobRuntime.cancel(jobId);
      },
      enqueueGenerateTx: (tx, input, opts) =>
        services.jobRuntime.enqueueTx(tx, 'painting.generate', input, opts),
      listActiveGenerateTx: (tx) => services.job.getActiveByTypeTx(tx, 'painting.generate'),
      findActiveGenerateTx: (tx, idempotencyKey) =>
        services.job.findActiveByIdempotencyKeyTx(tx, idempotencyKey),
    },
    paintings: services.painting,
    getModel: (id) => services.model.getById(id),
  });
}
