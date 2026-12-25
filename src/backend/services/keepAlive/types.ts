import type { Event } from '@/backend/core/lifecycle';
import type { BackgroundExecutionStatus } from '@/shared/contracts/backgroundExecution';

/** A foreground user action with measurable work, never a restored or automatic workload. */
export type KeepAliveTask = {
  /** Destination shared with the optional app card for this task. */
  readonly deepLinkUrl?: string;
  title: string;
  subtitle: string;
  completedUnitCount: number;
  totalUnitCount: number;
};

export type KeepAliveLease = {
  /** Idempotent; the last release stops shared execution protection. */
  release(outcome?: 'completed'): void;
  /** Actual work milestones; platforms without task progress may omit this capability. */
  update?(progress: Partial<Omit<KeepAliveTask, 'deepLinkUrl'>>): void;
};

export type KeepAliveSource = {
  /** A pending native request reserves presentation until admission is decided. */
  readonly systemActivities?: {
    has(deepLinkUrl: string): boolean;
    hasActive(): boolean;
    onChange: Event<string | undefined>;
  };
  getStatus?(): BackgroundExecutionStatus;
  subscribe?(listener: () => void): () => void;
  /**
   * Holds background execution for the caller. `onInterrupt` fires when the
   * platform revokes execution before release; sources that cannot be revoked
   * never call it.
   */
  acquire(
    tag: string,
    onInterrupt?: (reason: Error) => void | Promise<void>,
    task?: KeepAliveTask,
  ): KeepAliveLease;
};
