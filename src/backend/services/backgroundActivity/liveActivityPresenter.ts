import type { LiveActivityDismissalPolicy, LiveActivityFactory } from 'expo-widgets';

import {
  BACKGROUND_ACTIVITY_LINGER_MS,
  type BackgroundActivityBaseProps,
} from '@/shared/backgroundActivity/types';
import { loggerService } from '@/shared/core/logger/LoggerService';

import { fitLiveActivityProps } from './liveActivityPayload';
import { type BackgroundActivityPresenter, noopBackgroundActivityPresenter } from './presenter';

const logger = loggerService.withContext('LiveActivityPresenter');

function readTerminalPhase(props: BackgroundActivityBaseProps): string | undefined {
  return props.phase === 'completed' || props.phase === 'failed' || props.phase === 'cancelled'
    ? props.phase
    : undefined;
}

/**
 * Wraps a feature-registered expo-widgets Live Activity factory as a presenter.
 * Composition loads the native factory at first presentation or orphan cleanup.
 * Platforms without a factory get the no-op presenter.
 */
export function createLiveActivityPresenter<Props extends BackgroundActivityBaseProps & object>(
  loadFactory: (() => LiveActivityFactory<Props>) | undefined,
): BackgroundActivityPresenter<Props> {
  if (!loadFactory) return noopBackgroundActivityPresenter();

  let factory: LiveActivityFactory<Props> | undefined;
  const getFactory = () => (factory ??= loadFactory());

  return {
    // Request while visible, then keep the same activity through app transitions.
    presentWhile: 'always',
    requiresForegroundStart: true,
    requiresPredecessorRetirement: true,
    shouldHoldLeaseUntilDelivery: true,
    clearOrphans: async () => {
      const activities = getFactory().getInstances();
      await Promise.all(activities.map((activity) => activity.end('immediate')));
      return activities.length;
    },
    start: (props, deepLinkUrl) => {
      const factory = getFactory();
      // expo-widgets prunes ended native handles only when enumerating instances.
      // Sweep before each start so a long-lived factory cannot accumulate them.
      factory.getInstances();
      const activity = factory.start(fitLiveActivityProps(props, deepLinkUrl), deepLinkUrl);
      logger.info('Live Activity lifecycle', {
        operation: 'background.live_activity.start',
        outcome: 'started',
      });
      return {
        // Check before retiring/recreating a surface so a user-dismissed task
        // stays dismissed. The factory exposes active and stale instances only.
        isActive: () =>
          factory.getInstances().some((current) => current.getId() === activity.getId()),
        // An ended activity stays on the Lock Screen until its dismissal date.
        // Ending it again retires it as soon as the user has seen the result.
        dismiss: () => activity.end('immediate'),
        end: async (policy, endProps) => {
          const finishedAt = endProps.finishedAtEpochMs ?? Date.now();
          // `default` would leave a settled reply on the Lock Screen for up to
          // four hours, and a dead process could no longer retire it. The
          // library's `after()` helper builds this value, but importing it
          // would resolve the native module on every platform.
          const dismissal: LiveActivityDismissalPolicy =
            policy === 'immediate'
              ? 'immediate'
              : { after: new Date(finishedAt + BACKGROUND_ACTIVITY_LINGER_MS) };
          const phase = readTerminalPhase(endProps);
          const phaseFact = phase ? { phase } : {};
          let boundedProps: typeof endProps;
          try {
            boundedProps = fitLiveActivityProps(endProps, deepLinkUrl);
          } catch (error) {
            // Lifecycle records stay info-level; BackgroundActivityManager owns the failure warning.
            logger.info('Live Activity lifecycle', {
              operation: 'background.live_activity.end',
              outcome: 'invalid_props',
              ...phaseFact,
            });
            // Invalid final metadata must not leave a running card behind.
            await activity.end('immediate');
            throw error;
          }
          try {
            await activity.end(dismissal, boundedProps, new Date(finishedAt));
            logger.info('Live Activity lifecycle', {
              operation: 'background.live_activity.end',
              outcome: policy === 'immediate' ? 'immediate' : 'deferred',
              ...phaseFact,
            });
          } catch (error) {
            logger.info('Live Activity lifecycle', {
              operation: 'background.live_activity.end',
              outcome: 'failed',
              ...phaseFact,
            });
            throw error;
          }
        },
        update: async (updateProps) =>
          activity.update(fitLiveActivityProps(updateProps, deepLinkUrl)),
      };
    },
  };
}
