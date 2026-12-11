import { ActionApprovalGate } from '@/backend/services/actionApproval';
import { raceAbort } from '@/backend/utils/raceAbort';
import type {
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
  pauseDetail: string | null;
  pendingConfirmation: PhoneControlPendingConfirmation | null;
  errorMessage: string | null;
}>;

const CLEAR_PAUSE = { pauseReason: null, pauseDetail: null, pendingConfirmation: null };

export class TaskGate {
  private state: GateState = { status: 'idle', ...CLEAR_PAUSE, errorMessage: null };
  private epoch = 0;
  private observation = new AbortController();
  private readonly waiters = new Set<() => void>();
  private confirmation?: { id: string; resolve(choice: ActionApprovalChoice): void };
  private blockedPackage?: string;
  readonly approval: ActionApprovalGate;

  constructor(
    private readonly onChange: (state: GateState) => void,
    provenance: ActionRunProvenance,
    settings?: ActionApprovalSettings,
  ) {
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

  get generation() {
    return this.epoch;
  }

  get observationSignal() {
    return this.observation.signal;
  }

  get pauseReason() {
    return this.state.pauseReason;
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

  pause(reason: PhoneControlTakeoverReason, detail?: string) {
    if (this.status === 'idle' || this.isFinished) return;
    if (
      this.status !== 'running' &&
      this.status !== 'confirming' &&
      this.state.pauseReason === reason
    )
      return;
    const status = reason === 'manual' || reason === 'user_interrupt' ? 'paused' : 'waiting_user';
    this.invalidate({ status, pauseReason: reason, pauseDetail: detail ?? null });
  }

  resume() {
    if (this.status === 'paused' || this.status === 'waiting_user')
      this.publish({ status: 'running', ...CLEAR_PAUSE });
  }

  complete() {
    if (this.status === 'running') this.invalidate({ status: 'completed', ...CLEAR_PAUSE });
  }

  stop(error?: Error) {
    if (this.isFinished) return;
    this.invalidate({ status: error ? 'error' : 'stopped', errorMessage: error?.message ?? null });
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
      this.confirmation = { id: pending.id, resolve };
    });
    this.publish({
      status: 'confirming',
      pauseReason: 'sensitive_action',
      pendingConfirmation: pending,
    });
    try {
      const choice = await raceAbort(response, signal);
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

  respondToConfirmation(id: string, choice: ActionApprovalChoice | boolean) {
    const pending = this.state.pendingConfirmation;
    if (this.status !== 'confirming' || pending?.id !== id) return;
    const allowed = choice === true || choice === 'once';
    const taskWide =
      choice === 'task' &&
      pending.allowTaskWide &&
      !pending.isPayment &&
      pending.riskLevel !== 'unknown';
    this.confirmation?.resolve(taskWide ? 'task' : allowed ? 'once' : 'deny');
    this.publish({ pendingConfirmation: null });
  }

  private invalidate(patch: Partial<GateState>) {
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
