import type { DbService } from '@/backend/data/db/DbService';
import { createVideosModule } from '@/backend/services/videos';
import { reviewVideoInputs } from '@/backend/services/videos/videoFileStorage';
import { VIDEO_JOB_TYPE } from '@/shared/contracts/videos';

import type { BackendServices } from '../../backendServices';
import { trackStorageWrite } from '../trackStorageWrite';

export function composeVideos(
  services: BackendServices,
  db: DbService,
  writes: Set<Promise<unknown>>,
) {
  return createVideosModule({
    ai: services.ai,
    inspect: reviewVideoInputs,
    jobs: services.job,
    withWriteTx: (run) => trackStorageWrite(writes, db.withWriteTx(run)),
    enqueue: (tx, input, options) =>
      services.jobRuntime.enqueueTx(tx, VIDEO_JOB_TYPE, input, options),
    async cancel(id) {
      await services.jobRuntime.cancel(id);
    },
  });
}
