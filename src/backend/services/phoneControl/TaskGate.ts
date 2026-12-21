import { ActionApprovalGate } from '@/backend/services/actionApproval';
import { raceAbort } from '@/backend/utils/raceAbort';
import type {
  PhoneControlPauseDetail,
  PhoneControlPendingConfirmation,
  PhoneControlTakeoverReason,
  PhoneControlTaskStatus,
} from '@/shared/contracts/phoneControl';
import type {
  ActionApprovalChoice,
  ActionApprovalSettings,
  ActionRunProvenance,
} from '@/shared/utils/actionRiskPolicy';

import { phoneControlAppBlocked } from './phoneControlAppAccess';

type GateState = Readonly<{
  status: PhoneControlTaskStatus;
  pauseReason: PhoneControlTakeoverReason | null;
  pauseDetail: PhoneControlPauseDetail | null;
  pendingConfirmation: PhoneControlPendingConfirmation | null;
  manualControl: boolean;
  errorMessage: string | null;
}>;

const CLEAR_PAUSE = {
  pauseReason: null,
  pauseDetail: null,
  pendingConfirmation: null,
  manualControl: false,
};

export class TaskGate {
  private state: GateState = { status: 'idle', ...CLEAR_PAUSE, errorMessage: null };
  private epoch = 0;
  private observation = new AbortController();
  private interruptions = 0;
  private readonly waiters = new Set<() => void>();
  private confirmation?: {
    id: string;
    expiresAt: number;
    resolve(choice: ActionApprovalChoice): void;
  };
  private blockedPackage?: string;
  private preManualPause?: {
    status: 'paused' | 'waiting_user';
    pauseReason: PhoneControlTakeoverReason | null;
    pauseDetail: PhoneControlPauseDetail | null;
  };
  private readonly confirmationTimeoutMs: number;
  readonly approval: ActionApprovalGate;

  constructor(
    private readonly onChange: (state: GateState) => void,
    provenance: ActionRunProvenance,
    settings?: ActionApprovalSettings & { confirmationTimeoutMs?: number },
  ) {
    this.confirmationTimeoutMs = settings?.confirmationTimeoutMs ?? 600_000;
    this.approval = new ActionApprovalGate(provenance, settings);
  }

  get appBlocked() {
    return this.blockedPackage;
  }

  blockApp(packageName: string) {
    if (this.isFinished) return;
    this.blockedPackage = packageName;
    this.stop(new Error(phoneControlAppBlocked(packageName).summary));
  }

  get status() {
    return this.state.status;
  }

  get interruptionCount() {
    return this.interruptions;
  }

  get generation() {
    return this.epoch;
  }

  get observationSignal() {
    return this.observation.signal;
  }

  get pauseReason() {
    return this.state.pauseReason;
  }

  get manualControl() {
    return this.state.manualControl;
  }

  get isFinished() {
    return this.status === 'completed' || this.status === 'stopped' || this.status === 'error';
  }

  isCurrent(generation: number) {
    return this.status === 'running' && this.epoch === generation;
  }

  start() {
    if (this.status === 'idle') this.publish({ status: 'running' });
  }

  pause(reason: PhoneControlTakeoverReason, detail?: PhoneControlPauseDetail) {
    if (this.status === 'idle' || this.isFinished) return;
    if (
      this.status !== 'running' &&
      this.status !== 'confirming' &&
      !this.state.manualControl &&
      this.state.pauseReason === reason &&
      (!detail || this.state.pauseDetail === detail)
    )
      return;
    const status = reason === 'manual' || reason === 'user_interrupt' ? 'paused' : 'waiting_user';
    this.invalidate({
      status,
      pauseReason: reason,
      pauseDetail: detail ?? null,
      manualControl: false,
    });
  }

  beginManualControl(): boolean {
    if (this.status === 'idle' || this.isFinished || this.status === 'confirming') return false;
    if (this.state.manualControl) return true;
    this.preManualPause =
      this.status === 'paused' || this.status === 'waiting_user'
        ? {
            status: this.status,
            pauseReason: this.state.pauseReason,
            pauseDetail: this.state.pauseDetail,
          }
        : undefined;
    this.invalidate({
      status: 'paused',
      pauseReason: this.state.pauseReason ?? 'manual',
      pauseDetail: this.state.pauseDetail,
      manualControl: true,
    });
    return true;
  }

  endManualControl(resumeIfPaused = true) {
    if (!this.state.manualControl || this.isFinished) return;
    const prior = this.preManualPause;
    this.preManualPause = undefined;
    if (!resumeIfPaused && prior) {
      this.publish({
        status: prior.status,
        pauseReason: prior.pauseReason,
        pauseDetail: prior.pauseDetail,
        manualControl: false,
      });
      return;
    }
    this.publish({ status: 'running', ...CLEAR_PAUSE });
  }

  resume() {
    this.preManualPause = undefined;
    if (this.status === 'paused' || this.status === 'waiting_user')
      this.publish({ status: 'running', ...CLEAR_PAUSE });
  }

  complete() {
    if (this.status === 'running') this.invalidate({ status: 'completed', ...CLEAR_PAUSE });
  }

  stop(error?: Error) {
    if (this.isFinished) return;
    this.invalidate({
      status: error ? 'error' : 'stopped',
      manualControl: false,
      errorMessage: error?.message ?? null,
    });
  }

  invalidateObservation() {
    if (this.status === 'running' || this.status === 'confirming')
      this.invalidate({ status: 'running', ...CLEAR_PAUSE });
  }

  async waitForResume(signal: AbortSignal): Promise<void> {
    while (this.status !== 'running') {
      signal.throwIfAborted();
      if (this.isFinished) throw new Error(this.state.errorMessage ?? 'Phone Control task ended.');
      let wake!: () => void;
      const changed = new Promise<void>((resolve) => {
        wake = resolve;
      });
      this.waiters.add(wake);
      try {
        await raceAbort(changed, signal);
      } finally {
        this.waiters.delete(wake);
      }
    }
    signal.throwIfAborted();
  }

  async requestConfirmation(
    pending: PhoneControlPendingConfirmation,
    signal: AbortSignal,
    onApproved?: () => Promise<void>,
  ) {
    signal.throwIfAborted();
    if (this.status !== 'running') throw new Error('Phone Control is not ready for confirmation.');
    const response = new Promise<ActionApprovalChoice>((resolve) => {
      this.confirmation = {
        id: pending.id,
        expiresAt: Date.now() + this.confirmationTimeoutMs,
        resolve,
      };
    });
    const timeout = setTimeout(
      () => this.expireConfirmation(pending.id),
      this.confirmationTimeoutMs,
    );
    this.publish({
      status: 'confirming',
      pauseReason: 'sensitive_action',
      pendingConfirmation: pending,
      manualControl: false,
    });
    try {
      const choice = await raceAbort(response, signal).finally(() => clearTimeout(timeout));
      if (this.isFinished) throw new Error(this.state.errorMessage ?? 'Phone Control task ended.');
      if (choice !== 'deny' && this.confirmation?.id === pending.id) await onApproved?.();
      return choice;
    } finally {
      if (this.confirmation?.id === pending.id) {
        this.confirmation = undefined;
        this.publish({ status: 'running', ...CLEAR_PAUSE });
      }
    }
  }

  private expireConfirmation(id: string) {
    if (this.state.pendingConfirmation?.id !== id) return;
    this.invalidate({
      status: 'stopped',
      pauseReason: 'confirmation_timeout',
      manualControl: false,
      errorMessage: 'confirmation_timeout',
    });
  }

  respondToConfirmation(id: string, choice: ActionApprovalChoice | boolean) {
    const pending = this.state.pendingConfirmation;
    if (this.status !== 'confirming' || pending?.id !== id || !this.confirmation) return;
    if (Date.now() >= this.confirmation.expiresAt) return this.expireConfirmation(id);
    const allowed = choice === true || choice === 'once';
    const taskWide =
      choice === 'task' &&
      pending.allowTaskWide &&
      !pending.isPayment &&
      pending.riskLevel !== 'unknown';
    this.confirmation.resolve(taskWide ? 'task' : allowed ? 'once' : 'deny');
    this.publish({ pendingConfirmation: null });
  }

  private invalidate(patch: Partial<GateState>) {
    if (patch.status !== 'running') this.interruptions++;
    this.epoch++;
    const previous = this.observation;
    this.observation = new AbortController();
    const confirmation = this.confirmation;
    this.confirmation = undefined;
    if (patch.status === 'completed' || patch.status === 'stopped' || patch.status === 'error')
      this.approval.clear();
    this.publish({ ...patch, pendingConfirmation: null });
    previous.abort(new Error('Phone Control observation expired.'));
    confirmation?.resolve('deny');
  }

  private publish(patch: Partial<GateState>) {
    this.state = { ...this.state, ...patch };
    for (const wake of this.waiters) wake();
    this.waiters.clear();
    this.onChange(this.state);
  }
}
