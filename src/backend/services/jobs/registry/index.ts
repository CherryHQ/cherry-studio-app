import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import { creationService } from '@/backend/data/services/creation';
import { paintingService } from '@/backend/data/services/painting';
import type { BackgroundActivityManager } from '@/backend/services/backgroundActivity';
import type { BackgroundActivityEnvironment } from '@/backend/services/backgroundActivity/BackgroundActivityEnvironment';
import { paintingFileStorage } from '@/backend/services/paintings/paintingFileStorage';
import {
  createPaintingGenerateJobHandler,
  type PaintingAi,
} from '@/backend/services/paintings/tasks/generate';
import type { ScreenAwakeRuntime } from '@/backend/services/screenAwake';
import { createVideoGenerateJobHandler } from '@/backend/services/videos/tasks/generate';
import type { VideoAi } from '@/backend/services/videos/transport';
import { videoFileStorage } from '@/backend/services/videos/videoFileStorage';

import type { JobType } from '../definitions';
import type { JobHandler, JobHandlerFor } from '../types';

export type JobHandlerEntry = readonly [string, JobHandler];

/** Preserve payload/type checking at the one type-erasure boundary. */
export function jobHandlerEntry<K extends JobType>(
  type: K,
  handler: JobHandlerFor<K>,
): JobHandlerEntry {
  return Object.freeze([type, Object.freeze(handler) as JobHandler]);
}

/** Complete, immutable production handler registry assembled by the host. */
@Injectable('JobHandlerRegistry')
@ServicePhase(Phase.PostReady)
@DependsOn([
  'AiService',
  'BackgroundActivityManager',
  'BackgroundActivityEnvironment',
  'ScreenAwakeRuntime',
])
@AppStatePolicy('not-applicable')
export class JobHandlerRegistry extends BaseService {
  readonly entries: readonly JobHandlerEntry[];

  constructor(
    ai: PaintingAi & VideoAi,
    backgroundActivities: Pick<BackgroundActivityManager, 'startSession'>,
    environment: Pick<BackgroundActivityEnvironment, 'paintingPresenter' | 'translate'>,
    screenAwake: ScreenAwakeRuntime,
  ) {
    super();
    const handlers: { [K in JobType]: JobHandlerFor<K> } = {
      'video.generate': createVideoGenerateJobHandler({
        ai,
        creations: {
          getById: (id) => creationService.getById(id),
          async create(input) {
            const result = await creationService.create(input);
            publishDataApiChanges(['/creations', '/creations/' + result.id]);
            return result;
          },
        },
        storage: videoFileStorage,
      }),
      'painting.generate': createPaintingGenerateJobHandler({
        activities: {
          startSession: (input) =>
            backgroundActivities.startSession({
              ...input,
              presenter: environment.paintingPresenter,
            }),
        },
        ai,
        paintings: paintingService,
        screenAwake,
        storage: paintingFileStorage,
        translate: environment.translate,
      }),
    };
    const keys = Object.keys(handlers) as JobType[];
    this.entries = Object.freeze(
      keys.map(<K extends JobType>(key: K) => jobHandlerEntry(key, handlers[key])),
    );
  }
}
